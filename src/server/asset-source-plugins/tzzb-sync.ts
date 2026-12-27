import path from "node:path";
import { existsSync } from "node:fs";
import { decimalCompare } from "@/domain/decimal";
import { isRecord } from "@/shared/guards";
import { credentialsFrom, type TzzbCredentials } from "@/shared/tzzb-credentials";
import type { TzzbEvent, TzzbIssue, TzzbSnapshot, TzzbStatus } from "@/shared/tzzb-preview";
import { FileEncryptedSecretStore } from "@/server/credentials/secret-store";
import { hardenLocalDataPermissions } from "@/server/local-data-permissions";
import { disconnectTzzb, localSyncEnabled, runTzzbPreview, syncTzzb } from "./tzzb-client";

type Grant = {
  credentials: TzzbCredentials;
  phase: "active" | "renewing" | "mismatch" | "reauthorize" | "disconnecting";
  renewedAt: number | null;
};

const reference = "tzzb-local";
const minute = 60_000;
const empty = (): TzzbStatus => ({
  connected: false, running: null, issue: null, readAt: null, nextReadAt: null,
  renewedAt: null, refreshUntil: null, snapshot: null,
});

function decode(raw: string): Grant {
  const value: unknown = JSON.parse(raw);
  if (!isRecord(value) || (value.renewedAt !== null && !Number.isSafeInteger(value.renewedAt)) ||
    typeof value.phase !== "string" || !["active", "renewing", "mismatch", "reauthorize", "disconnecting"].includes(value.phase)) throw new Error();
  return { credentials: credentialsFrom(value.credentials), phase: value.phase as Grant["phase"], renewedAt: value.renewedAt as number | null };
}

function nextCheck(now: number, grant: Grant, failed: boolean) {
  const local = new Date(now + 8 * 60 * minute);
  const daytime = local.getUTCDay() % 6 !== 0 && local.getUTCHours() >= 9 && local.getUTCHours() < 16;
  const interval = (daytime ? 15 : 60) * minute;
  // First prove a full refresh cycle without a browser. Thereafter renew only
  // when a scheduled or manual read actually needs an access token.
  const due = failed ? now + 5 * minute : !grant.renewedAt && grant.credentials.validUntil > now
    ? grant.credentials.validUntil + 1500 : (Math.floor(now / interval) + 1) * interval + 30_000;
  return Math.min(due, grant.credentials.refreshUntil);
}

function changes(prev: TzzbSnapshot, next: TzzbSnapshot) {
  const old = new Map(prev.holdings.map(row => [row.code, row.quantity]));
  return {
    sourceTime: !prev.syncedAt || !next.syncedAt ? "unknown" : prev.syncedAt === next.syncedAt ? "same" : "advanced",
    quantities: old.size !== next.holdings.length || next.holdings.some(row => !old.has(row.code) ||
      decimalCompare(old.get(row.code)!, row.quantity) !== 0) ? "changed" : "same",
    available: prev.available === null || next.available === null ? "unknown" :
      decimalCompare(prev.available, next.available) ? "changed" : "same",
    market: decimalCompare(prev.market, next.market) ? "changed" : "same",
  };
}

/** This service has no access to the source repository or investment ledger.
 * Its only durable state is a separately encrypted local grant. */
class LocalTzzbSync {
  private readonly store: FileEncryptedSecretStore;
  private state = empty();
  private timer?: ReturnType<typeof setTimeout>;
  private pending?: Promise<void>;
  readonly ready: Promise<void>;

  constructor(directory: string) {
    if (existsSync(directory)) hardenLocalDataPermissions(directory);
    this.store = new FileEncryptedSecretStore(path.join(directory, "authorization.json"));
    this.ready = this.load().then(saved => {
      if (!saved) return;
      this.track(saved);
      if (saved.phase === "active") void this.sync("resume");
      else this.state.issue = saved.phase === "mismatch" ? "mismatch" :
        saved.phase === "disconnecting" ? "revokeLocal" : "reauthorize";
    }).catch(() => { this.state.issue = "storage"; });
  }

  private async load() {
    const raw = await this.store.get(reference);
    return raw === null ? null : decode(raw);
  }

  private async commit(previous: Grant | null, next: Grant | null) {
    // CAS compares the decrypted bytes, so every write must use the same
    // field order, including the first rotation after a process restart.
    const encode = (grant: Grant | null) => grant && JSON.stringify({
      credentials: grant.credentials, phase: grant.phase, renewedAt: grant.renewedAt,
    });
    if (!(await this.store.compareAndSet(reference, encode(previous), encode(next)))) throw new Error("同花顺连接已变更");
    if (next) this.track(next);
  }

  private track(grant: Grant) {
    this.state.connected = true;
    this.state.refreshUntil = grant.credentials.refreshUntil;
    this.state.renewedAt = grant.renewedAt;
  }

  status(): TzzbStatus { return { ...this.state }; }

  private stopTimer() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.state.nextReadAt = null;
  }

  private schedule(grant: Grant) {
    this.stopTimer();
    if (grant.phase !== "active") return;
    const now = Date.now();
    if (grant.credentials.refreshUntil <= now) {
      this.state.issue = "reauthorize";
      return;
    }
    const at = nextCheck(now, grant, !!this.state.issue);
    this.state.nextReadAt = at;
    this.timer = setTimeout(() => { void this.sync("automatic"); }, Math.max(0, at - now));
    this.timer.unref();
  }

  private accept(snapshot: TzzbSnapshot, reason: string) {
    const prior = this.state.snapshot;
    if (prior?.syncedAt && (!snapshot.syncedAt || snapshot.syncedAt < prior.syncedAt)) {
      this.state.issue = "older";
      return;
    }
    this.state.snapshot = snapshot;
    this.state.readAt = Date.now();
    this.state.issue = null;
    // Only non-identifying validation flags. Never log source values or errors.
    console.info("[tzzb-local]", JSON.stringify({
      reason, reconciled: true, fundsPresent: snapshot.available !== null,
      ...(prior ? changes(prior, snapshot) : {}),
    }));
  }

  async connect(signal: AbortSignal, send: (event: TzzbEvent) => void): Promise<TzzbEvent> {
    await this.ready;
    if (this.state.connected || this.state.running) return { phase: "error", issue: "busy" };
    this.state.running = "connect";
    let saved: Grant | undefined;
    try {
      if (await this.load()) return { phase: "error", issue: "busy" };
      const result = await runTzzbPreview(signal, send, async credentials => {
        signal.throwIfAborted();
        if (saved) throw new Error();
        const grant: Grant = { credentials, phase: "active", renewedAt: null };
        await this.commit(null, grant);
        saved = grant;
      });
      if (!saved) return result.phase === "error" ? result : { phase: "error", issue: "storage" };
      if (result.phase === "result") this.accept(result.snapshot, "connect");
      else this.state.issue = result.issue;
    } catch {
      this.state.issue = "storage";
      return { phase: "error", issue: "storage" };
    } finally {
      this.state.running = null;
      if (saved) this.schedule(saved);
    }
    return { phase: "connected", status: this.status() };
  }

  sync(reason: "resume" | "automatic" | "manual") {
    if (this.pending) return this.pending;
    if (!this.state.connected || this.state.running) return Promise.resolve();
    this.stopTimer();
    this.state.running = "sync";
    this.pending = this.read(reason).catch(() => {
      this.state.issue = "storage";
    }).finally(() => {
      this.state.running = null;
      this.pending = undefined;
    });
    return this.pending;
  }

  private async read(reason: string) {
    const saved = await this.load();
    if (!saved) { this.state = empty(); return; }
    if (saved.phase !== "active") return;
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
        await replace({ credentials, renewedAt: Date.now(), phase: "active" });
        console.info("[tzzb-local] renewed");
      });
      if (result.phase === "result") this.accept(result.snapshot, reason);
      else {
        this.state.issue = result.issue;
        if (result.issue === "reauthorize" || result.issue === "mismatch") await replace({ ...current, phase: result.issue });
      }
    } catch {
      this.state.issue = current.phase === "renewing" ? "reauthorize" : "connection";
    }
    if (current.phase === "renewing" && this.state.issue !== "revokeLocal") this.state.issue = "reauthorize";
    this.schedule(current);
  }

  async disconnect(): Promise<TzzbIssue | null> {
    if (this.state.running) return "busy";
    this.stopTimer();
    this.state.running = "disconnect";
    try {
      const saved = await this.load();
      if (!saved) { this.state = empty(); return null; }
      const disabled: Grant = { ...saved, phase: "disconnecting" };
      await this.commit(saved, disabled);
      this.state.snapshot = null;
      this.state.readAt = null;
      const revoked = await disconnectTzzb(saved.credentials).catch(() => false);
      await this.commit(disabled, null);
      this.state = empty();
      return revoked ? null : "revokeLocal";
    } catch {
      this.state.issue = "storage";
      return "storage";
    } finally { this.state.running = null; }
  }
}

export function localTzzbSync() {
  if (!localSyncEnabled()) throw new Error("仅供本机开发使用");
  const scope = globalThis as typeof globalThis & { __kanbanLocalTzzb?: LocalTzzbSync };
  const data = process.env.KANBAN_DATA_DIR?.trim() || path.join(process.cwd(), "data");
  return scope.__kanbanLocalTzzb ??= new LocalTzzbSync(path.join(data, "tzzb-local"));
}
