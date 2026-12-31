import path from "node:path";
import { existsSync } from "node:fs";
import { tzzbExpiresAt, tzzbPriorDay } from "@/domain/tzzb-holdings";
import { isRecord } from "@/shared/guards";
import { credentialsFrom, type TzzbCredentials } from "@/shared/tzzb-credentials";
import type { TzzbAuthorization, TzzbConsent, TzzbEvent, TzzbIssue, TzzbSnapshot, TzzbStatus } from "@/shared/tzzb-preview";
import { FileEncryptedSecretStore } from "@/server/credentials/secret-store";
import { hardenLocalDataPermissions } from "@/server/local-data-permissions";
import { localTzzbSite, localTzzbManualOnly } from "./tzzb-access";
import { connectTzzb, disconnectTzzb, syncTzzb } from "./tzzb-client";

type Grant = {
  credentials: TzzbCredentials;
  phase: "active" | "renewing" | "mismatch" | "reauthorize" | "disconnecting";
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
const minute = 60_000;
const empty = (): TzzbStatus => ({
  connected: false, running: null, issue: null, lastSuccessfulAt: null, lastAttemptAt: null, nextReadAt: null,
  renewedAt: null, refreshUntil: null, snapshot: null,
});

function decode(raw: string): Grant {
  const value: unknown = JSON.parse(raw);
  if (!isRecord(value) || (value.renewedAt !== null && !Number.isSafeInteger(value.renewedAt)) ||
    typeof value.phase !== "string" || !["active", "renewing", "mismatch", "reauthorize", "disconnecting"].includes(value.phase)) throw new Error();
  return {
    credentials: credentialsFrom(value.credentials), phase: value.phase as Grant["phase"], renewedAt: value.renewedAt as number | null,
    ...(value.previousRevocationUnconfirmed === true && { previousRevocationUnconfirmed: true }),
  };
}

function nextCheck(now: number, grant: Grant, failed: boolean) {
  const local = new Date(now + 8 * 60 * minute);
  const daytime = local.getUTCDay() % 6 !== 0 && local.getUTCHours() >= 9 && local.getUTCHours() < 16;
  const interval = (daytime ? 15 : 60) * minute;
  // First prove a full refresh cycle without a browser. Thereafter renew only
  // when a scheduled or manual read actually needs an access token.
  const due = failed ? now + 5 * minute : !grant.renewedAt && grant.credentials.validUntil > now
    ? grant.credentials.validUntil + 1500 : (Math.floor(now / interval) + 1) * interval + 30_000;
  return Math.min(due, grant.credentials.refreshUntil ?? grant.credentials.validUntil);
}

// Next loads instrumentation and route handlers separately. Keep only the
// shared schedule, store and last verified data across development reloads.
class LocalRuntime {
  readonly store: FileEncryptedSecretStore;
  state = empty();
  market?: { controller: AbortController; expiresAt: number };
  timer?: ReturnType<typeof setTimeout>;
  pending?: Promise<void>;
  ready?: Promise<void>;

  constructor(readonly directory: string, readonly reference: string) {
    this.store = new FileEncryptedSecretStore(path.join(directory, "authorization.json"));
  }
}

/** This service has no access to the source repository or investment ledger.
 * Its encrypted local slot holds either a grant or a revocation notice. */
class LocalTzzbSync {
  readonly ready: Promise<void>;
  private get state() { return this.runtime.state; }

  constructor(private readonly runtime: LocalRuntime) {
    if (localTzzbManualOnly()) this.stopTimer();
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
        if (localTzzbManualOnly() !== (saved.credentials.refresh === null) ||
            (saved.credentials.refreshUntil ?? saved.credentials.validUntil) <= Date.now()) this.state.issue = "reauthorize";
        else void this.sync("resume");
      } else this.state.issue = saved.phase === "mismatch" ? "mismatch" :
        saved.phase === "disconnecting" ? "revokeLocal" : "reauthorize";
    }).catch(() => { this.state.issue = "storage"; });
  }

  private async load(): Promise<Stored> {
    const raw = await this.runtime.store.get(this.runtime.reference);
    return raw === null || raw === notice ? raw : decode(raw);
  }

  private async persist(previous: Stored, next: Stored, canCommit?: () => boolean) {
    // CAS compares the decrypted bytes, so every write must use the same
    // field order, including the first rotation after a process restart.
    const encode = (grant: Stored) => grant === notice || grant === null ? grant : JSON.stringify({
      credentials: grant.credentials, phase: grant.phase, renewedAt: grant.renewedAt,
      previousRevocationUnconfirmed: grant.previousRevocationUnconfirmed,
    });
    const changed = await this.runtime.store.compareAndSet(this.runtime.reference, encode(previous), encode(next), canCommit);
    if (!changed) throw new Error("同花顺连接已变更");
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
    if (expires && expires <= Date.now() && status.issue !== "storage" && status.issue !== "revokeLocal" && status.issue !== "mismatch") {
      status.issue = "reauthorize";
      status.nextReadAt = null;
    }
    if (!status.issue && status.snapshot && tzzbPriorDay(status.snapshot)) status.issue = "stale";
    return status;
  }

  marketWindow() {
    const market = this.runtime.market;
    if (!market || market.expiresAt <= Date.now() || this.state.issue || this.state.running === "disconnect") return null;
    return { signal: market.controller.signal, expiresAt: market.expiresAt };
  }

  private stopMarket() {
    const market = this.runtime.market;
    this.runtime.market = undefined;
    market?.controller.abort();
  }

  private stopTimer() {
    clearTimeout(this.runtime.timer);
    this.runtime.timer = undefined;
    this.state.nextReadAt = null;
  }

  private schedule(grant: Grant) {
    this.stopTimer();
    if (grant.phase !== "active") return;
    const now = Date.now();
    if ((grant.credentials.refreshUntil ?? grant.credentials.validUntil) <= now) {
      this.state.issue = "reauthorize";
      return;
    }
    if (localTzzbManualOnly() || grant.credentials.refresh === null) return;
    const at = nextCheck(now, grant, !!this.state.issue);
    this.state.nextReadAt = at;
    this.runtime.timer = setTimeout(() => { void this.sync("automatic"); }, Math.max(0, at - now));
    this.runtime.timer.unref();
  }

  private isOlder(snapshot: TzzbSnapshot) {
    const at = this.state.snapshot?.syncedAt;
    return !!at && (!snapshot.syncedAt || snapshot.syncedAt < at);
  }

  private accept(snapshot: TzzbSnapshot, credentials: TzzbCredentials) {
    this.stopMarket();
    if (this.isOlder(snapshot)) {
      this.state.issue = "older";
      return;
    }
    const now = Date.now();
    this.state.snapshot = snapshot;
    this.state.lastSuccessfulAt = now;
    this.state.issue = snapshot.holdingsCheck.status === "unverified" ? "holdingMismatch" :
      tzzbPriorDay(snapshot, now) ? "stale" : null;
    if (!this.state.issue) {
      const expiresAt = Math.min(tzzbExpiresAt(snapshot), credentials.refreshUntil ?? credentials.validUntil);
      this.runtime.market = { controller: new AbortController(), expiresAt };
    }
  }

  async connect(signal: AbortSignal, send: (event: TzzbEvent) => void, action: TzzbAuthorization,
    consent: TzzbConsent, authorized: () => boolean): Promise<TzzbEvent> {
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
      let rejected: TzzbIssue | undefined;
      const canCommit = () => !signal.aborted && authorized();
      // A crash after issuance must leave a warning without displacing the old account.
      const marker: Stored = previous ? { ...previous, previousRevocationUnconfirmed: true } : notice;
      let exchanging = false;
      const beforeExchange = async () => {
        if (exchanging || !canCommit()) throw new Error();
        await this.persist(stored, marker, canCommit);
        exchanging = true;
      };
      const failure = await connectTzzb(signal, send, consent, previous?.credentials.accountId, beforeExchange, async (credentials, snapshot) => {
        if (!exchanging || saved || !canCommit()) throw new Error();
        if (this.isOlder(snapshot)) {
          rejected = "older";
          throw new Error();
        }
        // Persist the warning before revocation so interruption cannot hide it.
        const grant: Grant = { credentials, phase: "active", renewedAt: null,
          ...(stored && { previousRevocationUnconfirmed: true }) };
        await this.commit(marker, grant, canCommit);
        saved = grant;
        this.stopTimer();
        this.accept(snapshot, credentials);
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
        if (rejected) return { phase: "error", issue: rejected };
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
      if (saved) this.schedule(saved);
      else if (this.state.nextReadAt && this.state.nextReadAt <= Date.now()) void this.sync("automatic");
    }
    return { phase: "connected", status: this.status() };
  }

  sync(reason: "resume" | "automatic" | "manual") {
    if (reason !== "manual" && (localTzzbManualOnly() || !this.state.refreshUntil)) return Promise.resolve();
    if (this.runtime.pending) return this.runtime.pending;
    if (!this.state.connected || this.state.running) return Promise.resolve();
    this.stopTimer();
    this.state.running = "sync";
    this.runtime.pending = this.read().catch(() => {
      this.state.issue = "storage";
    }).finally(() => {
      this.state.running = null;
      this.runtime.pending = undefined;
      if (this.state.issue || !this.state.connected) this.stopMarket();
    });
    return this.runtime.pending;
  }

  private async read() {
    const saved = await this.load();
    if (!saved) { this.runtime.state = empty(); return; }
    if (saved === notice || saved.phase !== "active") return;
    if (localTzzbManualOnly() !== (saved.credentials.refresh === null)) {
      this.state.issue = "reauthorize";
      return;
    }
    this.state.lastAttemptAt = Date.now();
    let current = saved;
    const replace = async (next: Grant) => {
      await this.commit(current, next);
      current = next;
    };
    try {
      const result = await syncTzzb(saved.credentials, async () => {
        if (current.phase !== "active") throw new Error();
        // Persist the in-flight marker before the POST. A crash must not
        // cause a possibly consumed rotating refresh token to be replayed.
        await replace({ ...current, phase: "renewing" });
      }, async credentials => {
        if (current.phase !== "renewing" || credentials.accountId !== saved.credentials.accountId ||
          credentials.clientId !== saved.credentials.clientId || credentials.auth !== saved.credentials.auth) throw new Error();
        await replace({ ...current, credentials, renewedAt: Date.now(), phase: "active" });
      });
      if (result.phase === "result") this.accept(result.snapshot, current.credentials);
      else {
        this.stopMarket();
        this.state.issue = result.issue;
        if (current.phase !== "renewing" && (result.issue === "reauthorize" || result.issue === "mismatch")) {
          await replace({ ...current, phase: result.issue });
        }
      }
    } catch {
      this.state.issue = current.phase === "renewing" ? "reauthorize" : "connection";
    }
    if (current.phase === "renewing") {
      this.state.previousRevocationUnconfirmed = true;
      this.state.issue = "reauthorize";
    }
    this.schedule(current);
  }

  async disconnect(): Promise<TzzbIssue | null> {
    if (this.state.running) return "busy";
    if (!this.state.connected) return this.state.issue;
    this.stopTimer();
    this.state.running = "disconnect";
    this.stopMarket();
    try {
      const saved = await this.load();
      if (!saved) { this.runtime.state = empty(); return null; }
      if (saved === notice) return "revokeLocal";
      const disabled: Grant = { ...saved, phase: "disconnecting",
        previousRevocationUnconfirmed: unresolvedRevocation(saved) || undefined };
      await this.commit(saved, disabled);
      this.state.snapshot = null;
      this.state.lastSuccessfulAt = null;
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
