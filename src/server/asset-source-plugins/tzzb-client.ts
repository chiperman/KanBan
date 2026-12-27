import { credentialsFrom, type TzzbCredentials } from "@/shared/tzzb-credentials";
import { isRecord } from "@/shared/guards";
import {
  isPreviewLaunchUrl, previewIssues, type TzzbEvent, type TzzbIssue, type TzzbSnapshot,
} from "@/shared/tzzb-preview";
import { bundledPluginPackages, bundledPluginRoot } from "./registry";
import { PluginSession } from "./stdio-host";

export function localSyncEnabled() {
  return process.env.NODE_ENV === "development" && process.env.PORT === "3000" && process.env.APP_ENV !== "test";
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

// Rebuild the response field by field. Do not forward arbitrary plugin JSON.
function snapshot(raw: unknown): TzzbSnapshot {
  if (!isRecord(raw) || typeof raw.brokerNamed !== "boolean" ||
    (raw.syncedAt !== null && (typeof raw.syncedAt !== "number" || !Number.isSafeInteger(raw.syncedAt) ||
      raw.syncedAt <= 0 || raw.syncedAt > Date.now() + 120_000)) ||
    !Array.isArray(raw.holdings) || !raw.holdings.length) throw new Error();
  const holdings = raw.holdings.map((item: unknown) => {
    if (!isRecord(item) || typeof item.code !== "string" || !/^[A-Za-z0-9._-]{1,24}$/.test(item.code) ||
      (item.name !== null && (typeof item.name !== "string" || item.name.length > 80 || /[\p{C}<>]/u.test(item.name)))) {
      throw new Error();
    }
    return {
      code: item.code, name: item.name, quantity: amount(item.quantity), price: amount(item.price),
      cost: optionalAmount(item.cost), value: amount(item.value), profit: optionalAmount(item.profit),
    };
  });
  return {
    brokerNamed: raw.brokerNamed, syncedAt: raw.syncedAt, asset: amount(raw.asset),
    market: amount(raw.market), available: optionalAmount(raw.available), holdings,
  };
}

type Save = (credentials: TzzbCredentials) => Promise<void>;
type ReadResult = Extract<TzzbEvent, { phase: "result" | "error" }>;

function workerFor(save?: Save, renewing?: () => Promise<void>) {
  const pkg = bundledPluginPackages(bundledPluginRoot()).find(p => p.manifest.id === "plugin:tzzb");
  if (!pkg?.available() || pkg.manifest.capabilities.length !== 1 ||
    pkg.manifest.capabilities[0] !== "extension.call" || pkg.manifest.configuration?.length) throw new Error();
  return new PluginSession(pkg, undefined, undefined, async (method, input) => {
    if (method === "tzzb.renewing" && renewing && input === null) await renewing();
    else if (method === "tzzb.save" && save) await save(credentialsFrom(input));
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
  try { return { phase: "result", snapshot: snapshot(result.snapshot) }; }
  catch { return { phase: "error", issue: "incomplete" }; }
}

export async function runTzzbPreview(signal: AbortSignal, send: (event: TzzbEvent) => void, save?: Save): Promise<ReadResult> {
  const worker = workerFor(save);
  const ctx = context(8 * 60_000);
  // Don't kill the worker on disconnect. It may still have to revoke a token.
  const cancel = () => {
    void worker.invoke("extension.call", { method: "cancelWeb", input: null }, ctx).catch(() => {});
  };
  let finishing = false;
  try {
    await worker.invoke("initialize", {}, ctx);
    signal.throwIfAborted();
    signal.addEventListener("abort", cancel, { once: true });
    const method = save ? "connect" : "webPreview";
    const result = await worker.invoke("extension.call", { method, input: null }, ctx, 60_000, event => {
      if (!isRecord(event) || signal.aborted) return;
      if (isPreviewLaunchUrl(event.url)) send({ phase: "authorize", url: event.url });
      else if (event.phase === "finishing") {
        finishing = true;
        send({ phase: "finishing" });
      }
    });
    const parsed = parseResult(result);
    if (parsed.phase === "result" && !finishing) throw new Error();
    return parsed;
  } catch {
    return { phase: "error", issue: finishing ? (save ? "revokeLocal" : "revoke") : "connection" };
  } finally {
    signal.removeEventListener("abort", cancel);
    worker.close();
  }
}

export async function syncTzzb(input: TzzbCredentials, renewing: () => Promise<void>, save: Save) {
  const worker = workerFor(save, renewing);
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
