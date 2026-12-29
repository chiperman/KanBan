import path from "node:path";
import { existsSync } from "node:fs";
import { decimalCompare } from "@/domain/decimal";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { isRecord } from "@/shared/guards";
import { credentialsFrom, type TzzbCredentials } from "@/shared/tzzb-credentials";
import type { TzzbAuthorization, TzzbEvent, TzzbIssue, TzzbSnapshot, TzzbStatus } from "@/shared/tzzb-preview";
import { FileEncryptedSecretStore } from "@/server/credentials/secret-store";
import { hardenLocalDataPermissions } from "@/server/local-data-permissions";
import { connectTzzb, disconnectTzzb, localSyncEnabled, syncTzzb } from "./tzzb-client";

type Grant = {
  credentials: TzzbCredentials;
  phase: "active" | "renewing" | "mismatch" | "reauthorize" | "disconnecting";
  renewedAt: number | null;
};

const reference = "tzzb-local";
const minute = 60_000;
const empty = (): TzzbStatus => ({
  connected: false, running: null, issue: null, lastSuccessfulAt: null, lastAttemptAt: null, nextReadAt: null,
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
    market: prev.market === null || next.market === null ? "unknown" :
      decimalCompare(prev.market, next.market) ? "changed" : "same",
  };
}

function priorDay(snapshot: TzzbSnapshot, now: number) {
  return !!snapshot.syncedAt && shanghaiDay(new Date(snapshot.syncedAt)) < shanghaiDay(new Date(now));
}

// Next loads instrumentation and route handlers separately. Keep only the
// shared schedule, store and last verified data across development reloads.
class LocalRuntime {
  readonly store: FileEncryptedSecretStore;
  state = empty();
  timer?: ReturnType<typeof setTimeout>;
  pending?: Promise<void>;
  ready?: Promise<void>;

  constructor(directory: string) {
    if (existsSync(directory)) hardenLocalDataPermissions(directory);
    this.store = new FileEncryptedSecretStore(path.join(directory, "authorization.json"));
  }
}

/** This service has no access to the source repository or investment ledger.
 * Its only durable state is a separately encrypted local grant. */
class LocalTzzbSync {
  readonly ready: Promise<void>;
  private get state() { return this.runtime.state; }

  constructor(private readonly runtime: LocalRuntime) {
    this.ready = runtime.ready ??= this.load().then(saved => {
      if (!saved) return;
      this.track(saved);
      if (saved.phase === "active") void this.sync("resume");
      else this.state.issue = saved.phase === "mismatch" ? "mismatch" :
        saved.phase === "disconnecting" ? "revokeLocal" : "reauthorize";
    }).catch(() => { this.state.issue = "storage"; });
  }

  private async load() {
    const raw = await this.runtime.store.get(reference);
    return raw === null ? null : decode(raw);
  }

  private async commit(previous: Grant | null, next: Grant | null) {
    // CAS compares the decrypted bytes, so every write must use the same
    // field order, including the first rotation after a process restart.
    const encode = (grant: Grant | null) => grant && JSON.stringify({
      credentials: grant.credentials, phase: grant.phase, renewedAt: grant.renewedAt,
    });
    if (!(await this.runtime.store.compareAndSet(reference, encode(previous), encode(next)))) throw new Error("同花顺连接已变更");
    if (next) this.track(next);
  }

  private track(grant: Grant) {
    this.state.connected = true;
    this.state.refreshUntil = grant.credentials.refreshUntil;
    this.state.renewedAt = grant.renewedAt;
  }

  status(): TzzbStatus { return { ...this.state }; }

  private stopTimer() {
    clearTimeout(this.runtime.timer);
    this.runtime.timer = undefined;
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
    this.runtime.timer = setTimeout(() => { void this.sync("automatic"); }, Math.max(0, at - now));
    this.runtime.timer.unref();
  }

  private isOlder(snapshot: TzzbSnapshot) {
    const at = this.state.snapshot?.syncedAt;
    return !!at && (!snapshot.syncedAt || snapshot.syncedAt < at);
  }

  private accept(snapshot: TzzbSnapshot, reason: string) {
    const prior = this.state.snapshot;
    if (this.isOlder(snapshot)) {
      this.state.issue = "older";
      return;
    }
    const now = Date.now();
    this.state.snapshot = snapshot;
    this.state.lastSuccessfulAt = now;
    this.state.issue = snapshot.holdingsCheck.status === "unverified" ? "holdingMismatch" :
      priorDay(snapshot, now) ? "stale" : null;
    // Only non-identifying validation flags. Never log source values or errors.
    console.info("[tzzb-local]", JSON.stringify({
      reason, reconciled: snapshot.holdingsCheck.status === "verified", fundsPresent: snapshot.available !== null,
      issue: this.state.issue,
      ...(prior ? changes(prior, snapshot) : {}),
    }));
  }

  async connect(signal: AbortSignal, send: (event: TzzbEvent) => void, action: TzzbAuthorization): Promise<TzzbEvent> {
    await this.ready;
    const replacing = action === "reauthorize";
    if (this.state.connected !== replacing || this.state.running) return { phase: "error", issue: "busy" };
    this.state.running = action;
    this.state.lastAttemptAt = Date.now();
    let saved: Grant | undefined;
    let previousRevocationUnconfirmed = false;
    try {
      const previous = await this.load();
      if (!!previous !== replacing || previous?.phase === "disconnecting") return { phase: "error", issue: "busy" };
      let rejected: TzzbIssue | undefined;
      // Keep the current grant and snapshot until the plugin has verified the
      // same account and the host has validated the whole replacement.
      const issue = await connectTzzb(signal, send, previous?.credentials.accountId, async (credentials, snapshot) => {
        signal.throwIfAborted();
        if (saved) throw new Error();
        if (this.isOlder(snapshot)) {
          rejected = "older";
          throw new Error();
        }
        const grant: Grant = { credentials, phase: "active", renewedAt: null };
        await this.commit(previous, grant);
        saved = grant;
        this.stopTimer();
        this.accept(snapshot, action);
      });
      if (!saved) return { phase: "error", issue: issue === "revokeLocal" ? issue : rejected ?? issue ?? "storage" };
      if (previous) {
        previousRevocationUnconfirmed = !await disconnectTzzb(previous.credentials).catch(() => false);
      }
    } catch {
      return { phase: "error", issue: "storage" };
    } finally {
      this.state.running = null;
      if (saved) this.schedule(saved);
      else if (this.state.nextReadAt && this.state.nextReadAt <= Date.now()) void this.sync("automatic");
    }
    return { phase: "connected", status: this.status(), previousRevocationUnconfirmed };
  }

  sync(reason: "resume" | "automatic" | "manual") {
    if (this.runtime.pending) return this.runtime.pending;
    if (!this.state.connected || this.state.running) return Promise.resolve();
    this.stopTimer();
    this.state.running = "sync";
    this.runtime.pending = this.read(reason).catch(() => {
      this.state.issue = "storage";
    }).finally(() => {
      this.state.running = null;
      this.runtime.pending = undefined;
    });
    return this.runtime.pending;
  }

  private async read(reason: string) {
    const saved = await this.load();
    if (!saved) { this.runtime.state = empty(); return; }
    if (saved.phase !== "active") return;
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
      if (!saved) { this.runtime.state = empty(); return null; }
      const disabled: Grant = { ...saved, phase: "disconnecting" };
      await this.commit(saved, disabled);
      this.state.snapshot = null;
      this.state.lastSuccessfulAt = null;
      this.state.lastAttemptAt = null;
      const revoked = await disconnectTzzb(saved.credentials).catch(() => false);
      await this.commit(disabled, null);
      this.runtime.state = empty();
      return revoked ? null : "revokeLocal";
    } catch {
      this.state.issue = "storage";
      return "storage";
    } finally { this.state.running = null; }
  }
}

export function localTzzbSync() {
  if (!localSyncEnabled()) throw new Error("仅供本机开发使用");
  const scope = globalThis as typeof globalThis & { __kanbanLocalTzzb?: LocalRuntime };
  const data = process.env.KANBAN_DATA_DIR?.trim() || path.join(process.cwd(), "data");
  return new LocalTzzbSync(scope.__kanbanLocalTzzb ??= new LocalRuntime(path.join(data, "tzzb-local")));
}
