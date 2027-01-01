import { credentialsFrom, type TzzbCredentials } from "@/shared/tzzb-credentials";
import { isRecord } from "@/shared/guards";
import {
  isPreviewLaunchUrl, parseTzzbDiagnostic, previewIssues, type TzzbEvent, type TzzbIssue,
} from "@/shared/tzzb-preview";
import { bundledPluginPackages, bundledPluginRoot } from "./registry";
import { PluginSession } from "./stdio-host";
import type { StoredAssets } from "@/shared/tzzb-assets";
import { TzzbRead } from "./tzzb-assets";
import { allowsTzzbRenewal, localTzzbSite } from "./tzzb-access";

type Save = (credentials: TzzbCredentials, priorUnconfirmed: boolean) => Promise<void>;

function workerFor(writer?: { authorized: () => boolean; save: Save; beforeExchange: () => Promise<void>; read?: (input: unknown) => unknown }) {
  const pkg = bundledPluginPackages(bundledPluginRoot()).find(p => p.manifest.id === "plugin:tzzb");
  if (!pkg?.available() || pkg.manifest.capabilities.length !== 1 ||
    pkg.manifest.capabilities[0] !== "extension.call" || pkg.manifest.configuration?.length) throw new Error();
  return new PluginSession(pkg, undefined, undefined, async (method, input) => {
    if (writer && method === "tzzb.authorized" && input === null) return writer.authorized();
    if (writer?.read && method === "tzzb.plan") return writer.read(input);
    if (writer && method === "tzzb.exchanging" && input === null) await writer.beforeExchange();
    else if (writer && method === "tzzb.save" && isRecord(input) && typeof input.priorUnconfirmed === "boolean") {
      await writer.save(credentialsFrom(input.credentials), input.priorUnconfirmed);
    } else throw new Error("不允许此凭证操作");
    return null;
  });
}

function context(timeoutMs: number) {
  return {
    signal: AbortSignal.timeout(timeoutMs),
    persistCredentials: async () => { throw new Error("同花顺不能写入来源凭证"); },
  };
}

export async function connectTzzb(signal: AbortSignal, send: (event: TzzbEvent) => void,
  renewable: boolean, authorized: () => boolean, beforeExchange: () => Promise<void>, accept: Save): Promise<Extract<TzzbEvent, { phase: "error" }> | null> {
  if (!localTzzbSite() || (renewable && !allowsTzzbRenewal())) return { phase: "error", issue: "consent" };
  let finishing = false;
  let worker: PluginSession | undefined;
  const ctx = context(8 * 60_000);
  // Don't kill the worker on disconnect. It may still have to revoke a token.
  const cancel = () => {
    void worker?.invoke("extension.call", { method: "cancelWeb", input: null }, ctx).catch(() => {});
  };
  try {
    worker = workerFor({ authorized, beforeExchange, save: async (credentials, priorUnconfirmed) => {
      signal.throwIfAborted();
      if (!finishing || priorUnconfirmed || credentials.access === credentials.refresh || (credentials.refresh !== null) !== renewable ||
          credentials.validUntil <= Date.now() || (renewable &&
            (!allowsTzzbRenewal() || !credentials.refreshUntil || credentials.refreshUntil <= Date.now()))) throw new Error();
      await accept(credentials, false);
    } });
    await worker.invoke("initialize", {}, ctx);
    signal.throwIfAborted();
    signal.addEventListener("abort", cancel, { once: true });
    const result = await worker.invoke("extension.call", {
      method: renewable ? "connectRenewable" : "connectManual", input: null,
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

export async function readTzzb(action: "verify" | "sync", input: TzzbCredentials, beforeExchange: () => Promise<void>, save: Save,
  authorized: () => boolean, previous?: StoredAssets): Promise<StoredAssets | TzzbIssue | null> {
  const query = action === "sync" ? new TzzbRead(previous) : null;
  const read = query ? (input: unknown) => {
    if (!authorized()) throw new Error();
    return input === null ? true : query.next(input);
  } : undefined;
  const worker = workerFor({ authorized, save, beforeExchange, read });
  try {
    const result = await worker.invoke("extension.call", { method: action, input }, context(180_000), 180_000);
    if (isRecord(result) && result.phase === "verified") return query ? query.assets ?? "connection" : null;
    if (isRecord(result) && result.phase === "error" && typeof result.issue === "string" &&
        Object.hasOwn(previewIssues, result.issue)) return result.issue as TzzbIssue;
    throw new Error();
  } finally { worker.close(); }
}

export async function readTzzbDay(input: TzzbCredentials, identity: string, day: string, currency: string | null, authorized: () => boolean) {
  const stop = async () => { throw new Error("查询单日盈亏不更新授权"); };
  const query = new TzzbRead(undefined, { identity, day, currency });
  const worker = workerFor({ authorized, beforeExchange: stop, save: stop, read: data => {
    if (!authorized()) throw new Error();
    return data === null ? true : query.next(data);
  } });
  try {
    const result = await worker.invoke("extension.call", {
      method: "day", input: { ...input, refresh: null, refreshUntil: null },
    }, context(60_000), 60_000);
    if (!isRecord(result)) return null;
    if (result.phase === "error" && result.issue === "reauthorize") return { issue: "denied" };
    return result.phase === "verified" && query.detail ? { detail: query.detail } : null;
  } finally { worker.close(); }
}

export async function disconnectTzzb(input: TzzbCredentials) {
  const worker = workerFor();
  try {
    const result = await worker.invoke("extension.call", { method: "disconnect", input }, context(45_000), 45_000);
    return isRecord(result) && result.revoked === true;
  } finally { worker.close(); }
}

export async function tzzbCatalog(input: TzzbCredentials, authorized: () => boolean) {
  const stop = async () => { throw new Error("工具目录查询不更新凭据"); };
  const worker = workerFor({ authorized, beforeExchange: stop, save: stop });
  try {
    const result = await worker.invoke("extension.call", { method: "catalog", input }, context(45_000), 45_000);
    if (!isRecord(result) || result.phase !== "verified" || !Array.isArray(result.results)) return null;
    return result.results.filter(isRecord).map(({ name, title, description, inputSchema, outputSchema, annotations }) =>
      ({ name, title, description, inputSchema, outputSchema, annotations }));
  } finally { worker.close(); }
}
