import { currentQuoteRound } from "@/server/refresh/reference-quote-round";
import { isIsoInstant, isRecord } from "@/shared/guards";
import type { ExternalServiceConfiguration, Prices } from "@/server/ports";
import type { ExternalServiceVerifier } from "@/server/credentials/external-service-store";
import { AssetSourcePluginUnavailableError } from "@/server/asset-sync-diagnostics";
import { invokePlugin, type PluginPackage } from "./stdio-host";
type Packages = readonly PluginPackage[] | (() => readonly PluginPackage[]);
const current = (p: Packages) => typeof p === "function" ? p() : p;
const context = () => ({ signal: AbortSignal.timeout(60_000), persistCredentials: async () => { throw new Error("服务插件不能保存来源凭证"); } });

export function pluginReferencePrices(packages: Packages, services: ExternalServiceConfiguration): Prices {
  // 仅共享公开报价。不同服务实例、插件版本、采集轮次不共享任何结果。
  const batches = new WeakMap<object, { pkg: PluginPackage; request: Promise<unknown> }>();
  const unscoped = {};
  return { async quote(symbol) {
    const id = symbol.toUpperCase();
    if (id !== "BTC" && id !== "USDT") return null;
    const pkg = current(packages).find(p => p.manifest.id === "plugin:coingecko");
    if (!pkg?.available()) return null;

    const key = currentQuoteRound() ?? unscoped;
    let batch = batches.get(key);
    if (batch?.pkg !== pkg) {
      const request = invokePlugin(pkg, "extension.call", { method: "quotes" }, context(), undefined, 60_000, services);
      batch = { pkg, request };
      batches.set(key, batch);
    }
    let reusable = false;
    try {
      const quotes = await batch.request;
      if (!isRecord(quotes)) throw new SyntaxError("参考行情插件返回无效报价");
      const q = quotes[id];
      if (q == null) return null;
      if (!isRecord(q) || q.symbol !== id || q.currency !== "USD" || !isIsoInstant(q.quotedAt) ||
          typeof q.price !== "string" || !/^\d+(\.\d+)?$/.test(q.price) || Number(q.price) <= 0) {
        throw new SyntaxError("参考行情插件返回无效报价");
      }
      // 缺价和失败允许下一次重试。预览等轮次外的操作仅合并在途请求。
      reusable = key !== unscoped && !!quotes.BTC && !!quotes.USDT;
      return { symbol: id, currency: q.currency, price: q.price, quotedAt: new Date(q.quotedAt) };
    } finally {
      if (!reusable && batches.get(key) === batch) batches.delete(key);
    }
  } };
}

export function pluginConfigurationVerifier(packages: Packages): ExternalServiceVerifier {
 return async input => {
   const installed = current(packages);
   const [coinGecko, ethereum, bsc] = ([
     ["plugin:coingecko", { key: input.coinGeckoDemoApiKey }],
     ["evm-watch-ethereum", { url: input.ethereumRpcUrl }],
     ["evm-watch-bsc", { url: input.bscRpcUrl }],
   ] as const).map(([id, params]) => {
     const pkg = installed.find(p => p.manifest.id === id);
     if (!pkg?.available()) throw new AssetSourcePluginUnavailableError();
     return () => invokePlugin(pkg, "extension.call", { method: "verify", input: params }, context());
   });
   // 同一 RPC 服务可能共用配额。写队列等所有验证结束，再按原顺序报告错误。
   const sharedOrigin = new URL(input.ethereumRpcUrl).origin === new URL(input.bscRpcUrl).origin;
   const results = await Promise.allSettled(sharedOrigin
     ? [coinGecko(), ethereum()]
     : [coinGecko(), ethereum(), bsc()]);
   const failed = results.find(result => result.status === "rejected");
   if (failed) throw failed.reason;
   if (sharedOrigin) await bsc();
 };
}
