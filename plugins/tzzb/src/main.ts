import manifest from "../manifest.json" with { type: "json" };
import type { AssetSourcePluginManifest } from "../../sdk/protocol";
import { serveAssetSourcePlugin } from "../../sdk/stdio-server";
import { isRecord } from "@/shared/guards";
import { credentialsFrom } from "@/shared/tzzb-credentials";
import { revokeGrant, verifyGrant, type Observation, type SaveGrant } from "./oauth";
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
    read: async () => { throw new Error("TZZB MCP 仅提供连接验证，不支持资产读取"); },
    async call(method, input, context) {
      if (!used && (method === "verify" || method === "disconnect")) {
        used = true;
        const saved = credentialsFrom(input);
        if (method === "disconnect") return { revoked: await revokeGrant(saved) };
        const result = await verifyGrant(saved, context.signal, beforeExchange, save);
        return "verified" in result
          ? { phase: "verified" }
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
        if (!isRecord(input) || typeof input.production !== "boolean" || Object.keys(input).length !== 1) throw new Error("连接确认无效");
        web = new AbortController();
        try {
          const result = await preview(AbortSignal.any([web.signal, context.signal]), context.notify, {
            beforeExchange, production: input.production, manualOnly: method === "connectManual",
            save,
          });
          return result.ok
            ? { phase: "connected" }
            : { phase: "error", issue: result.issue ?? "connection", diagnostic: result.diagnostic };
        } finally { web = undefined; }
      }

      const result = await preview(context.signal, context.notify, value => { observation = value; });
      if (!observation) return result;
      // Keep the original RPC open so the host does not idle out the process.
      // No polling is scheduled. Each verification requires an explicit check.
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
