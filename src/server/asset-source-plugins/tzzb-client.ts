import { credentialsFrom, type TzzbCredentials } from "@/shared/tzzb-credentials";
import { isRecord } from "@/shared/guards";
import {
  isPreviewLaunchUrl, parseTzzbDiagnostic, previewIssues, type TzzbConsent, type TzzbEvent, type TzzbIssue,
} from "@/shared/tzzb-preview";
import { bundledPluginPackages, bundledPluginRoot } from "./registry";
import { PluginSession } from "./stdio-host";
import { localTzzbManualOnly, localTzzbSite } from "./tzzb-access";

type Save = (credentials: TzzbCredentials) => Promise<void>;

function workerFor(writer?: { save: Save; beforeExchange: () => Promise<void> }) {
  const pkg = bundledPluginPackages(bundledPluginRoot()).find(p => p.manifest.id === "plugin:tzzb");
  if (!pkg?.available() || pkg.manifest.capabilities.length !== 1 ||
    pkg.manifest.capabilities[0] !== "extension.call" || pkg.manifest.configuration?.length) throw new Error();
  return new PluginSession(pkg, undefined, undefined, async (method, input) => {
    if (writer && method === "tzzb.exchanging" && input === null) await writer.beforeExchange();
    else if (writer && method === "tzzb.save") await writer.save(credentialsFrom(input));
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

export async function connectTzzb(signal: AbortSignal, send: (event: TzzbEvent) => void,
  consent: TzzbConsent, beforeExchange: () => Promise<void>, accept: Save): Promise<Extract<TzzbEvent, { phase: "error" }> | null> {
  const { manualOnly } = consent;
  const site = localTzzbSite();
  if (!site || manualOnly !== localTzzbManualOnly()) return { phase: "error", issue: "consent" };
  let finishing = false;
  let worker: PluginSession | undefined;
  const ctx = context(8 * 60_000);
  // Don't kill the worker on disconnect. It may still have to revoke a token.
  const cancel = () => {
    void worker?.invoke("extension.call", { method: "cancelWeb", input: null }, ctx).catch(() => {});
  };
  try {
    worker = workerFor({ beforeExchange, save: async credentials => {
      signal.throwIfAborted();
      if (!finishing || manualOnly !== localTzzbManualOnly() || manualOnly !== (credentials.refresh === null)) throw new Error();
      await accept(credentials);
    } });
    await worker.invoke("initialize", {}, ctx);
    signal.throwIfAborted();
    if (manualOnly !== localTzzbManualOnly()) return { phase: "error", issue: "consent" };
    signal.addEventListener("abort", cancel, { once: true });
    const result = await worker.invoke("extension.call", {
      method: manualOnly ? "connectManual" : "connect", input: { production: site.production },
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

export async function verifyTzzb(input: TzzbCredentials, beforeExchange: () => Promise<void>, save: Save): Promise<TzzbIssue | null> {
  const worker = workerFor({ save, beforeExchange });
  try {
    const result = await worker.invoke("extension.call", { method: "verify", input }, context(180_000), 180_000);
    if (isRecord(result) && result.phase === "verified") return null;
    if (isRecord(result) && result.phase === "error" && typeof result.issue === "string" &&
        Object.hasOwn(previewIssues, result.issue)) return result.issue as TzzbIssue;
    throw new Error();
  } finally { worker.close(); }
}

export async function disconnectTzzb(input: TzzbCredentials) {
  const worker = workerFor();
  try {
    const result = await worker.invoke("extension.call", { method: "disconnect", input }, context(45_000), 45_000);
    return isRecord(result) && result.revoked === true;
  } finally { worker.close(); }
}
