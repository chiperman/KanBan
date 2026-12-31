import path from "node:path";
import { existsSync } from "node:fs";
import { isRecord } from "@/shared/guards";
import { credentialsFrom, type TzzbCredentials } from "@/shared/tzzb-credentials";
import { needsTzzbAuthorization, type TzzbAuthorization, type TzzbEvent, type TzzbIssue, type TzzbStatus } from "@/shared/tzzb-preview";
import { FileEncryptedSecretStore } from "@/server/credentials/secret-store";
import { hardenLocalDataPermissions } from "@/server/local-data-permissions";
import { allowsSavedTzzbGrant, localTzzbSite } from "./tzzb-access";
import { connectTzzb, disconnectTzzb, readTzzb } from "./tzzb-client";
import { storedAssets, tzzbAssets, type StoredAssets } from "@/shared/tzzb-assets";

type Grant = {
  assets?: StoredAssets;
  credentials: TzzbCredentials;
  phase: "active" | "renewing" | "reauthorize" | "disconnecting";
  renewedAt: number | null;
  previousRevocationUnconfirmed?: true;
};

// An interrupted exchange may have issued a grant the host never received.
// Revoking the last known pair alone cannot resolve that uncertainty.
function unresolvedRevocation(grant: Grant) {
  return grant.phase === "renewing" || !!grant.previousRevocationUnconfirmed;
}

// Replace the encrypted grant atomically with a credential-free notice.
const notice = "revocation-unconfirmed";
type Stored = Grant | typeof notice | null;
const empty = (): TzzbStatus => ({
  connected: false, running: null, issue: null, lastVerifiedAt: null, lastAttemptAt: null,
  renewedAt: null, refreshUntil: null,
});

function decode(raw: string): Grant {
  const value: unknown = JSON.parse(raw);
  if (!isRecord(value) || (value.renewedAt !== null && !Number.isSafeInteger(value.renewedAt))) throw new Error();
  // A blocked grant must remain revocable, never usable for verification or renewal.
  const phase = value.phase === "mismatch" ? "reauthorize" : value.phase;
  if (phase !== "active" && phase !== "renewing" && phase !== "reauthorize" && phase !== "disconnecting") throw new Error();
  return {
    assets: storedAssets.safeParse(value.assets).data,
    credentials: credentialsFrom(value.credentials), phase, renewedAt: value.renewedAt as number | null,
    ...(value.previousRevocationUnconfirmed === true && { previousRevocationUnconfirmed: true }),
  };
}

// Share connection state across route handlers without scheduling background requests.
class LocalRuntime {
  readonly store: FileEncryptedSecretStore;
  state = empty();
  pending?: Promise<boolean>;
  ready?: Promise<void>;

  constructor(readonly directory: string, readonly reference: string) {
    this.store = new FileEncryptedSecretStore(path.join(directory, "authorization.json"));
  }
}

/** This service has no access to the source repository or investment ledger.
 * The encrypted snapshot belongs to one grant and is replaced atomically with it. */
class LocalTzzbSync {
  readonly ready: Promise<void>;
  private get state() { return this.runtime.state; }

  constructor(private readonly runtime: LocalRuntime) {
    this.ready = runtime.ready ??= Promise.resolve().then(() => {
      runtime.store.assertKeyConfigured();
      if (existsSync(runtime.directory)) hardenLocalDataPermissions(runtime.directory);
      return this.load();
    }).then(saved => {
      if (!saved) return;
      if (saved === notice) { this.state.issue = "revokeLocal"; return; }
      this.track(saved);
      this.state.previousRevocationUnconfirmed = unresolvedRevocation(saved);
      if (saved.phase === "active") {
        if (!allowsSavedTzzbGrant(saved.credentials.refresh) ||
            (saved.credentials.refreshUntil ?? saved.credentials.validUntil) <= Date.now()) this.state.issue = "reauthorize";
      } else this.state.issue = saved.phase === "disconnecting" ? "revokeLocal" : "reauthorize";
    }).catch(() => { this.state.issue = "storage"; });
  }

  // Compare the exact encrypted store payload even when parsing drops extra fields.
  private async load(): Promise<Stored> {
    const raw = await this.runtime.store.get(this.runtime.reference);
    if (raw === null || raw === notice) return raw;
    const grant = decode(raw);
    this.encoded.set(grant, raw);
    return grant;
  }

  private readonly encoded = new WeakMap<Grant, string>();

  private async persist(previous: Stored, next: Stored, canCommit?: () => boolean) {
    const expected = previous === notice || previous === null ? previous : this.encoded.get(previous);
    if (expected === undefined) throw new Error("未确认原授权");
    const value = next === notice || next === null ? next : JSON.stringify(next);
    const changed = await this.runtime.store.compareAndSet(this.runtime.reference, expected, value, canCommit);
    if (!changed) throw new Error("同花顺连接已变更");
    if (next && next !== notice) this.encoded.set(next, value!);
  }

  private async commit(previous: Stored, next: Stored, canCommit?: () => boolean) {
    await this.persist(previous, next, canCommit);
    if (next === notice || next === null) {
      this.runtime.state = { ...empty(), issue: next === notice ? "revokeLocal" : null };
    } else this.track(next);
  }

  private track(grant: Grant) {
    this.state.connected = true;
    this.state.accessUntil = grant.credentials.validUntil;
    this.state.refreshUntil = grant.credentials.refreshUntil;
    this.state.renewedAt = grant.renewedAt;
    this.state.previousRevocationUnconfirmed = grant.previousRevocationUnconfirmed;
  }

  status(): TzzbStatus {
    const status = { ...this.state };
    const expires = status.refreshUntil ?? status.accessUntil;
    if (expires && expires <= Date.now() && status.issue !== "storage" && status.issue !== "revokeLocal") {
      status.issue = "grantExpired";
    }
    return status;
  }

  async connect(signal: AbortSignal, send: (event: TzzbEvent) => void, action: TzzbAuthorization,
    authorized: () => boolean): Promise<TzzbEvent> {
    await this.ready;
    const replacing = action === "reauthorize";
    if (this.state.issue === "storage") return { phase: "error", issue: "storage" };
    if (this.state.connected !== replacing || this.state.running) return { phase: "error", issue: "busy" };
    this.state.running = action;
    this.state.lastAttemptAt = Date.now();
    let saved: Grant | undefined;
    try {
      const stored = await this.load();
      const previous = stored === notice ? null : stored;
      if (!!previous !== replacing || previous?.phase === "disconnecting") return { phase: "error", issue: "busy" };
      const canCommit = () => !signal.aborted && authorized();
      // A crash after issuance must leave a warning without displacing the old connection.
      const marker: Stored = previous ? { ...previous, previousRevocationUnconfirmed: true } : notice;
      let exchanging = false;
      const beforeExchange = async () => {
        if (exchanging || !canCommit()) throw new Error();
        await this.persist(stored, marker, canCommit);
        exchanging = true;
      };
      const failure = await connectTzzb(signal, send, beforeExchange, async credentials => {
        if (!exchanging || saved || !canCommit()) throw new Error();
        // Persist the warning before revocation so interruption cannot hide it.
        const grant: Grant = { credentials, phase: "active", renewedAt: null,
          ...(stored && { previousRevocationUnconfirmed: true }) };
        await this.commit(marker, grant, canCommit);
        saved = grant;
        this.state.lastVerifiedAt = Date.now();
        this.state.issue = null;
      });
      if (!saved) {
        if (exchanging) {
          if (!failure || failure.issue === "revokeLocal") {
            if (previous) this.state.previousRevocationUnconfirmed = true;
            else this.state.issue = "revokeLocal";
            return failure ?? { phase: "error", issue: "revokeLocal" };
          }
          await this.persist(marker, stored);
        }
        return failure ?? { phase: "error", issue: "storage", diagnostic: { stage: "storage", category: "failed" } };
      }
      if (previous) {
        const revoked = await disconnectTzzb(previous.credentials).catch(() => false);
        if (revoked && !unresolvedRevocation(previous)) {
          const cleared: Grant = { ...saved, previousRevocationUnconfirmed: undefined };
          // The new connection is already committed. If clearing fails,
          // keep its conservative warning instead of reporting a failed grant.
          try {
            await this.commit(saved, cleared);
            saved = cleared;
          } catch { /* retain the persisted warning */ }
        }
      }
    } catch {
      return { phase: "error", issue: "storage", diagnostic: { stage: "storage", category: "failed" } };
    } finally {
      this.state.running = null;
    }
    if (authorized()) await this.check("sync", authorized);
    return { phase: "connected", status: this.status() };
  }

  async assets() {
    const grant = await this.load();
    if (!grant || grant === notice || grant.phase === "disconnecting" || !grant.assets) return;
    return tzzbAssets.parse(grant.assets);
  }

  check(action: "verify" | "sync", authorized: () => boolean) {
    if (this.runtime.pending && this.state.running === action) return this.runtime.pending;
    if (!this.state.connected || this.state.running || this.status().issue === "grantExpired") return Promise.resolve(false);
    this.state.running = action;
    this.runtime.pending = this.checkConnection(action, authorized).catch(() => {
      this.state.issue = "storage";
      return false;
    }).finally(() => {
      this.state.running = null;
      this.runtime.pending = undefined;
    });
    return this.runtime.pending;
  }

  private async checkConnection(action: "verify" | "sync", authorized: () => boolean): Promise<boolean> {
    const saved = await this.load();
    if (!saved) { this.runtime.state = empty(); return false; }
    if (saved === notice || saved.phase !== "active" || !authorized()) return false;
    if (!allowsSavedTzzbGrant(saved.credentials.refresh)) {
      this.state.issue = "reauthorize";
      return false;
    }
    this.state.lastAttemptAt = Date.now();
    let current = saved;
    const replace = async (next: Grant) => {
      await this.commit(current, next);
      current = next;
    };
    try {
      const result = await readTzzb(action, saved.credentials, async () => {
        if (!authorized() || current.phase !== "active") throw new Error();
        // Persist the in-flight marker before the POST. A crash must not
        // cause a possibly consumed rotating refresh token to be replayed.
        await replace({ ...current, phase: "renewing" });
      }, async credentials => {
        if (current.phase !== "renewing" || !credentials.refresh ||
          credentials.clientId !== saved.credentials.clientId || credentials.auth !== saved.credentials.auth) throw new Error();
        await replace({ ...current, credentials, renewedAt: Date.now(), phase: "active" });
      }, authorized, saved.assets);
      if (typeof result !== "string") {
        const completed = Date.now();
        if (current.phase !== "active" || !authorized() ||
          (current.credentials.refreshUntil ?? current.credentials.validUntil) <= completed) return false;
        if (result) await this.commit(current, { ...current, assets: result }, authorized);
        this.state.issue = null;
        this.state.lastVerifiedAt = completed;
        return true;
      }
      this.state.issue = result;
      if (current.phase !== "renewing" && needsTzzbAuthorization(result)) {
        await replace({ ...current, phase: "reauthorize" });
      }
    } catch {
      this.state.issue = current.phase === "renewing" ? "reauthorize" : "connection";
    }
    if (current.phase === "renewing") {
      this.state.previousRevocationUnconfirmed = true;
      this.state.issue = "reauthorize";
    }
    return false;
  }

  async disconnect(): Promise<TzzbIssue | null> {
    if (this.state.running) return "busy";
    if (!this.state.connected) return this.state.issue;
    this.state.running = "disconnect";
    try {
      const saved = await this.load();
      if (!saved) { this.runtime.state = empty(); return null; }
      if (saved === notice) return "revokeLocal";
      const disabled: Grant = { ...saved, assets: undefined, phase: "disconnecting",
        previousRevocationUnconfirmed: unresolvedRevocation(saved) || undefined };
      await this.commit(saved, disabled);
      this.state.lastVerifiedAt = null;
      this.state.lastAttemptAt = null;
      const revoked = await disconnectTzzb(saved.credentials).catch(() => false);
      await this.commit(disabled, revoked && !unresolvedRevocation(saved) ? null : notice);
      return this.state.issue;
    } catch {
      this.state.issue = "storage";
      return "storage";
    } finally { this.state.running = null; }
  }
}

export function localTzzbSync() {
  const site = localTzzbSite();
  if (!site) throw new Error("仅支持本机 KanBan 服务");
  const scope = globalThis as typeof globalThis & { __kanbanLocalTzzb?: LocalRuntime };
  const data = process.env.KANBAN_DATA_DIR?.trim() || path.join(process.cwd(), "data");
  const slot = site.production ? "tzzb-3001" : "tzzb-local";
  const directory = path.resolve(data, slot);
  const runtime = scope.__kanbanLocalTzzb ??= new LocalRuntime(directory, slot);
  if (runtime.directory !== directory) throw new Error("本机连接目录已变化，请重启服务");
  return new LocalTzzbSync(runtime);
}
