import type { WorkbenchSource } from "@/domain/asset-sources";
import { categories, categoryOf } from "@/domain/account-portfolio";

export const accountGroups = [...categories, "多类账户"] as const;

export function sourceDescription(source: WorkbenchSource) {
  const group = categoryOf(source);
  switch (source.kind) {
    case "longbridge":
      return { group, type: "美股 · 港股 · 多币种现金", provider: "长桥 CLI", method: "账户净值" };
    case "manual":
      return { group, type: "手工余额", provider: "手工记录", method: "" };
    case "evm-watch-ethereum":
    case "evm-watch-bsc":
      return { group, type: "链上钱包", provider: source.kind === "evm-watch-ethereum" ? "以太坊主网" : "BNB Smart Chain", method: "公开地址查询" };
    case "binance":
    case "okx":
    case "bitget":
    case "bit":
      const platform = { binance: "Binance", okx: "OKX", bitget: "Bitget", bit: "BIT" }[source.kind];
      return { group, type: "交易所", provider: platform + " API", method: "只读授权" };
    default:
      return { group, type: "来源插件", provider: source.kind.slice("plugin:".length), method: "" };
  }
}
