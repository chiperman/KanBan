import manifest from "../manifest.json" with { type: "json" };
import type { AssetSourcePluginManifest } from "../../sdk/protocol";
import { serveAssetSourcePlugin } from "../../sdk/stdio-server";
import { isRecord } from "@/shared/guards";
import { credentialsFrom } from "@/shared/tzzb-credentials";
import { revokeGrant, syncGrant, type Observation, type SaveGrant } from "./oauth";
import { preview } from "./preview";

serveAssetSourcePlugin((_prices, host) => {
  let used = false;
  let observation: Observation | undefined;
  let web: AbortController | undefined;
  const beforeExchange = async () => { await host.host("tzzb.exchanging", null); };
  const save: SaveGrant = async input => { await host.host("tzzb.save", input); };
  const done = Promise.withResolvers<void>();
  return {
    manifest: manifest as AssetSourcePluginManifest,
    read: async () => { throw new Error("同花顺仅供本机核对，不提供资产来源读取"); },
    async call(method, input, context) {
      if (!used && (method === "sync" || method === "disconnect")) {
        used = true;
        const saved = credentialsFrom(input);
        if (method === "disconnect") return { revoked: await revokeGrant(saved) };
        const result = await syncGrant(saved, context.signal, beforeExchange, save);
        return "snapshot" in result
          ? { phase: "result", snapshot: result.snapshot }
          : { phase: "error", issue: result.issue };
      }
      const connecting = method === "connect" || method === "connectManual";
      if (!connecting && input != null) {
        throw new Error("同花顺连接参数无效");
      }
      if (method === "check" && observation) return observation.check(context.signal);
      if (method === "end" && observation) { done.resolve(); return null; }
      if (method === "cancelWeb" && web) { web.abort(); return null; }
      if (used || (!connecting && method !== "preview" && method !== "observe")) throw new Error("仅允许一次本机授权");
      used = true;
      if (method === "preview") return preview(context.signal, context.notify);
      if (connecting) {
        if (!isRecord(input) || typeof input.production !== "boolean" || typeof input.confirmedUnnamed !== "boolean" ||
            !(input.expectedAccount === null || (typeof input.expectedAccount === "string" &&
              input.expectedAccount.length > 0 && input.expectedAccount.length <= 512))) throw new Error("连接确认无效");
        web = new AbortController();
        try {
          const result = await preview(AbortSignal.any([web.signal, context.signal]), context.notify, {
            beforeExchange, production: input.production, manualOnly: method === "connectManual",
            expectedAccount: input.expectedAccount ?? undefined,
            confirmedUnnamed: input.confirmedUnnamed,
            save: async (credentials, snapshot) => { await host.host("tzzb.save", { credentials, snapshot }); },
          });
          return result.ok
            ? { phase: "connected" }
            : { phase: "error", issue: result.issue ?? "connection", diagnostic: result.diagnostic };
        } finally { web = undefined; }
      }

      const result = await preview(context.signal, context.notify, value => { observation = value; });
      if (!observation) return result;
      // Keep the original RPC open so the host does not idle out the process.
      // No polling is scheduled. Each comparison requires an explicit check.
      const limit = setTimeout(done.resolve, 24 * 60 * 60_000);
      const stop = () => done.resolve();
      context.signal.addEventListener("abort", stop, { once: true });
      try {
        context.notify({ phase: "observing", result });
        if (!context.signal.aborted) await done.promise;
      } finally {
        clearTimeout(limit);
        context.signal.removeEventListener("abort", stop);
      }
      const session = observation;
      observation = undefined;
      return session.close();
    },
  };
});
