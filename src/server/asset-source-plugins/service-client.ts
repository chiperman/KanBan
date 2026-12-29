import { PLUGIN_SERVICES } from "@/domain/plugin-services";
import type { ExternalServiceConfiguration, Prices, PriceQuote } from "@/server/ports";
import { ServiceConfigurationError, type ExternalServiceVerifier } from "@/server/plugin-service-configuration";
import { invokePlugin, type PluginPackage } from "./stdio-host";
type Packages = PluginPackage[] | (() => PluginPackage[]);
const current = (p: Packages) => typeof p === "function" ? p() : p;
const context = () => ({ signal: AbortSignal.timeout(60_000), persistCredentials: async () => { throw new Error("服务插件不能保存来源凭证"); } });
export function pluginReferencePrices(packages: Packages, services: ExternalServiceConfiguration): Prices {
 return { async quote(symbol) {
   const pkg = current(packages).find(p => p.manifest.id === PLUGIN_SERVICES.coinGecko.pluginId);
   if (!["USDT", "BTC"].includes(symbol.toUpperCase()) || !pkg?.available()) return null;
   // Requests for different symbols remain independent; the plugin owns vendor batching.
   return invokePlugin(pkg, "extension.call", { method: "quote", input: { symbol } }, context(), undefined, 60_000, services).then(raw => {
     if (raw === null) return null;
     const q = raw as PriceQuote;
     const date = new Date(q.quotedAt);
     if (q.symbol !== symbol.toUpperCase() || q.currency !== "USD" || !/^\d+(\.\d+)?$/.test(q.price) || Number(q.price) <= 0 || !Number.isFinite(date.getTime())) throw new SyntaxError("参考行情插件返回无效报价");
     return { symbol: q.symbol, currency: q.currency, price: q.price, quotedAt: date };
   });
 } };
}
export function pluginConfigurationVerifier(packages: Packages): ExternalServiceVerifier {
  return async ({ service, value }) => {
    const { pluginId, title } = PLUGIN_SERVICES[service];
    const pkg = current(packages).find(p => p.manifest.id === pluginId);
    if (!pkg?.available()) throw new ServiceConfigurationError(`${title} 插件不可用，请在插件市场检查安装状态。`);
    const input = service === "coinGecko" ? { key: value } : { url: value };
    try {
      await invokePlugin(pkg, "extension.call", { method: "verify", input }, context());
    } catch {
      throw new ServiceConfigurationError(service === "coinGecko"
        ? "CoinGecko 验证失败，请检查 Demo API 密钥和网络连接。"
        : `${title} 验证失败，请检查节点地址、所属网络和连通性。`);
    }
  };
}
