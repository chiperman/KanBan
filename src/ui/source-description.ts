import type { WorkbenchSource } from "@/domain/asset-sources";
import { sourceTrendClass } from "@/domain/daily-asset-snapshots";
import { categoryOf } from "./holdings/model";

export const accountGroups = ["证券账户", "虚拟货币", "现金账户", "其他账户"] as const;

export function sourceDescription(source: WorkbenchSource) {
  const category = categoryOf(source);
  const asset = sourceTrendClass(source);
  const group = category === "证券" || asset === "securities" ? "证券账户"
    : category === "交易所" || category === "钱包" || asset === "crypto" ? "虚拟货币"
    : source.manualAssetClass === "cash" ? "现金账户" : "其他账户";
  switch (source.kind) {
    case "longbridge":
      return { group, type: "美股 · 港股 · 多币种现金", provider: "长桥 CLI", method: "账户净值" };
    case "plugin:tzzb":
      return { group, type: "A 股账户", provider: "同花顺投资账本", method: "TZZB" };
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
      return { group, type: category, provider: platform + " API", method: "只读授权" };
    default:
      return { group, type: "来源插件", provider: source.kind.slice("plugin:".length), method: "" };
  }
}
