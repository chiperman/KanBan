import { reconcileTzzb } from "@/domain/tzzb-reconciliation";
import { credentialsFrom, type TzzbCredentials } from "@/shared/tzzb-credentials";
import { isRecord } from "@/shared/guards";
import {
  isPreviewLaunchUrl, parseTzzbDiagnostic, previewIssues, type TzzbConsent, type TzzbEvent, type TzzbIssue, type TzzbSnapshot,
} from "@/shared/tzzb-preview";
import { bundledPluginPackages, bundledPluginRoot } from "./registry";
import { PluginSession } from "./stdio-host";

export function localSyncEnabled() {
  return process.env.NODE_ENV === "development" && process.env.PORT === "3000" && process.env.APP_ENV !== "test";
}

export function localTzzbManualOnly() {
  return process.env.KANBAN_TZZB_MANUAL_ONLY === "1";
}

export function localPreviewEnabled(headers: Pick<Headers, "get">) {
  return localSyncEnabled() &&
    headers.get("host") === "localhost:3000" &&
    (headers.get("x-forwarded-host") ?? "localhost:3000") === "localhost:3000" &&
    (headers.get("x-forwarded-proto") ?? "http") === "http";
}

function amount(value: unknown) {
  if (typeof value !== "string" || !/^[+-]?\d{1,21}(?:\.\d{1,12})?$/.test(value)) throw new Error();
  return value;
}

function optionalAmount(value: unknown) {
  return value === null ? null : amount(value);
}

const holdingIssues = new Set(["market-total", "price-value", "invalid-row", "market-missing"]);

// Rebuild the response field by field. Do not forward arbitrary plugin JSON.
export function parseTzzbSnapshot(raw: unknown): TzzbSnapshot {
  if (!isRecord(raw) || typeof raw.brokerNamed !== "boolean" ||
    typeof raw.syncedAt !== "number" || !Number.isSafeInteger(raw.syncedAt) ||
    raw.syncedAt <= 0 || raw.syncedAt > Date.now() + 120_000 ||
    !Array.isArray(raw.holdings) || !isRecord(raw.holdingsCheck)) throw new Error();
  const holdings = raw.holdings.map((item: unknown) => {
    if (!isRecord(item) || typeof item.code !== "string" || !/^[A-Za-z0-9._-]{1,24}$/.test(item.code) ||
      (item.name !== null && (typeof item.name !== "string" || item.name.length > 80 || /[\p{C}<>]/u.test(item.name)))) {
      throw new Error();
    }
    return {
      code: item.code, name: item.name, quantity: amount(item.quantity), price: optionalAmount(item.price),
      cost: optionalAmount(item.cost), value: optionalAmount(item.value), profit: optionalAmount(item.profit),
    };
  });
  const issues = raw.holdingsCheck.issues;
  if (!Array.isArray(issues) || !issues.every(issue => typeof issue === "string" && holdingIssues.has(issue)) ||
      typeof raw.holdingsCheck.reportedRows !== "number" || !Number.isSafeInteger(raw.holdingsCheck.reportedRows) ||
      raw.holdingsCheck.reportedRows < holdings.length ||
      (raw.holdingsCheck.status !== "verified" && raw.holdingsCheck.status !== "unverified") ||
      (raw.holdingsCheck.status === "verified") !== (issues.length === 0)) throw new Error();
  const market = optionalAmount(raw.market);
  return {
    brokerNamed: raw.brokerNamed, syncedAt: raw.syncedAt, asset: amount(raw.asset),
    market, available: optionalAmount(raw.available), holdings,
    holdingsCheck: reconcileTzzb(holdings, market, raw.holdingsCheck.reportedRows,
      issues as TzzbSnapshot["holdingsCheck"]["issues"]),
  };
}

type Save = (credentials: TzzbCredentials) => Promise<void>;
type Accept = (credentials: TzzbCredentials, snapshot: TzzbSnapshot) => Promise<void>;
type ReadResult = Extract<TzzbEvent, { phase: "result" | "error" }>;

function workerFor(writer?: { accept: Accept } | { save: Save; renewing: () => Promise<void> }) {
  const pkg = bundledPluginPackages(bundledPluginRoot()).find(p => p.manifest.id === "plugin:tzzb");
  if (!pkg?.available() || pkg.manifest.capabilities.length !== 1 ||
    pkg.manifest.capabilities[0] !== "extension.call" || pkg.manifest.configuration?.length) throw new Error();
  return new PluginSession(pkg, undefined, undefined, async (method, input) => {
    if (writer && "accept" in writer && method === "tzzb.save" && isRecord(input)) {
      await writer.accept(credentialsFrom(input.credentials), parseTzzbSnapshot(input.snapshot));
    } else if (writer && "renewing" in writer && method === "tzzb.renewing" && input === null) await writer.renewing();
    else if (writer && "save" in writer && method === "tzzb.save") await writer.save(credentialsFrom(input));
    else throw new Error("不允许此凭证操作");
    return null;
  });
}

function context(timeoutMs: number) {
  return {
    signal: AbortSignal.timeout(timeoutMs),
    persistCredentials: async () => { throw new Error("同花顺不能写入来源凭证"); },
  };
}

function parseResult(result: unknown): ReadResult {
  if (isRecord(result) && result.phase === "error" && typeof result.issue === "string" && Object.hasOwn(previewIssues, result.issue)) {
    return { phase: "error", issue: result.issue as TzzbIssue };
  }
  if (!isRecord(result) || result.phase !== "result") throw new Error();
  try { return { phase: "result", snapshot: parseTzzbSnapshot(result.snapshot) }; }
  catch { return { phase: "error", issue: "incomplete" }; }
}

export async function connectTzzb(signal: AbortSignal, send: (event: TzzbEvent) => void,
  consent: TzzbConsent, expectedAccount: string | undefined, accept: Accept): Promise<Extract<TzzbEvent, { phase: "error" }> | null> {
  const { manualOnly, confirmedUnnamed } = consent;
  if (manualOnly !== localTzzbManualOnly()) return { phase: "error", issue: "consent" };
  let finishing = false;
  let worker: PluginSession | undefined;
  const ctx = context(8 * 60_000);
  // Don't kill the worker on disconnect. It may still have to revoke a token.
  const cancel = () => {
    void worker?.invoke("extension.call", { method: "cancelWeb", input: null }, ctx).catch(() => {});
  };
  try {
    worker = workerFor({ accept: async (credentials, holdings) => {
      signal.throwIfAborted();
      if (manualOnly !== localTzzbManualOnly() || (!holdings.brokerNamed && !confirmedUnnamed)) throw new Error();
      if (!finishing || manualOnly !== (credentials.refresh === null) || (expectedAccount && credentials.accountId !== expectedAccount)) throw new Error();
      await accept(credentials, holdings);
    } });
    await worker.invoke("initialize", {}, ctx);
    signal.throwIfAborted();
    if (manualOnly !== localTzzbManualOnly()) return { phase: "error", issue: "consent" };
    signal.addEventListener("abort", cancel, { once: true });
    const result = await worker.invoke("extension.call", {
      method: manualOnly ? "connectManual" : "connect", input: { expectedAccount: expectedAccount ?? null, confirmedUnnamed },
    }, ctx, 60_000, event => {
      if (!isRecord(event) || signal.aborted) return;
      if (isPreviewLaunchUrl(event.url)) send({ phase: "authorize", url: event.url });
      else if (event.phase === "finishing") {
        finishing = true;
        send({ phase: "finishing" });
      }
    });
    if (isRecord(result) && result.phase === "connected" && finishing) return null;
    if (isRecord(result) && result.phase === "error" && typeof result.issue === "string" &&
        Object.hasOwn(previewIssues, result.issue)) {
      return { phase: "error", issue: result.issue as TzzbIssue, diagnostic: parseTzzbDiagnostic(result.diagnostic) };
    }
    throw new Error();
  } catch {
    return { phase: "error", issue: finishing ? "revokeLocal" : "connection", diagnostic: { stage: "channel", category: "failed" } };
  } finally {
    signal.removeEventListener("abort", cancel);
    worker?.close();
  }
}

export async function syncTzzb(input: TzzbCredentials, renewing: () => Promise<void>, save: Save) {
  const worker = workerFor({ save, renewing });
  try {
    return parseResult(await worker.invoke("extension.call", { method: "sync", input }, context(180_000), 180_000));
  } finally { worker.close(); }
}

export async function disconnectTzzb(input: TzzbCredentials) {
  const worker = workerFor();
  try {
    const result = await worker.invoke("extension.call", { method: "disconnect", input }, context(45_000), 45_000);
    return isRecord(result) && result.revoked === true;
  } finally { worker.close(); }
}
