import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import type { WorkbenchSource } from "@/domain/asset-sources";
import { decimalAdd, decimalCompare, decimalDivide, decimalMultiply, decimalToFixed } from "@/domain/decimal";
import { activeSourceHoldings } from "@/domain/evm-token-preferences";
import { indexManualRecords, type ManualAssetRecord } from "@/domain/manual-asset-records";
import {
  convertCurrencyAmount, longbridgeReferenceRates, sourceReportingConversionRates,
  type ReportingCurrency,
} from "@/domain/valuation";
import type { AssetHolding } from "@/server/ports";
import { assetHoldingKeys } from "../asset-holding-display";
import { holdingFloatingProfit } from "../asset-source-card/holding-detail-model";
import { isLocalTzzbSource } from "../tzzb-sources";

export const categories = ["证券", "交易所", "钱包", "手工", "其他"] as const;
export type SourceCategory = typeof categories[number];

export function categoryOf(source: WorkbenchSource): SourceCategory {
  if (source.kind === "manual") return "手工";
  if (source.kind === "longbridge" || source.kind === "plugin:tzzb") return "证券";
  if (source.kind.startsWith("evm-watch-")) return "钱包";
  if (["binance", "okx", "bitget", "bit"].includes(source.kind)) return "交易所";
  return "其他";
}

export type Position = {
  key: string;
  source: WorkbenchSource;
  holding: AssetHolding | null;
  value: string | null;
  price: string | null;
  cost: string | null;
  profit: string | null;
};

export function positionsFor(sources: WorkbenchSource[], records: ManualAssetRecord[], day: string, currency: ReportingCurrency) {
  const rates = longbridgeReferenceRates(sources);
  const balances = indexManualRecords(records);
  return sources.flatMap<Position>(source => {
    const fx = sourceReportingConversionRates(source, rates);
    const convert = (amount: string | null, unit: string) =>
      amount == null ? null : convertCurrencyAmount(amount, unit, currency, fx);
    if (source.kind === "manual") {
      const balance = balances.get(source.id)?.(day);
      return balance ? [{ key: "manual:" + source.id, source, holding: null,
        value: convert(balance.amount, balance.currency), price: null, cost: null, profit: null }] : [];
    }
    const holdings = isLocalTzzbSource(source) && source.quoteValuation?.holdings.length
      ? source.quoteValuation.holdings : source.snapshot.holdings;
    const keys = assetHoldingKeys(source.id, holdings);
    return activeSourceHoldings({ ...source, snapshot: { ...source.snapshot, holdings } }).map(holding => {
      const { currentPrice, currency: unit, sourceMarketValue } = holding;
      return {
        key: keys.get(holding)!, source, holding,
        value: sourceMarketValue ? convert(sourceMarketValue.amount, sourceMarketValue.currency) : convert(holding.marketValue, unit),
        price: currentPrice && convert(currentPrice.amount, currentPrice.currency),
        cost: convert(holding.costPrice, unit),
        profit: convert(holdingFloatingProfit(holding), unit),
      };
    });
  });
}

// 仅合并具有明确身份且单位一致的仓位。不同合约、包装币和相似代码保持独立。
function groupKey({ key, holding, source }: Position) {
  if (!holding) return key;
  const { economicAssetKey, symbol, currency, assetClass } = holding;
  const identity = economicAssetKey || (source.kind === "longbridge" && assetClass === "securities" ? symbol : null);
  return identity ? JSON.stringify([source.kind, assetClass, identity, symbol, currency]) : key;
}

export function sumKnown(amounts: (string | null)[]) {
  return amounts.length && amounts.every(value => value !== null) ? decimalAdd(...amounts) : null;
}

export function share(value: string | null, total: string | null) {
  if (value == null || !total || decimalCompare(total, "0") <= 0 || decimalCompare(value, "0") < 0) return null;
  const percent = decimalMultiply(decimalDivide(value, total), "100");
  return { width: Math.min(100, Number(percent)), label:
    decimalCompare(value, "0") > 0 && decimalCompare(percent, "0.05") < 0 ? "<0.1%" : decimalToFixed(percent, 1) + "%" };
}

export function groupPositions(rows: Position[]) {
  const groups = new Map<string, Position[]>();
  for (const row of rows) {
    const key = groupKey(row);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(row);
  }
  return Array.from(groups, ([key, parts]) => summarizePosition(key, parts));
}

function summarizePosition(key: string, parts: Position[]) {
  const { source, holding, price } = parts[0];
  const quantity = sumKnown(parts.map(row => row.holding?.quantity ?? null));
  const costTotal = sumKnown(parts.map(row => row.cost && row.holding ? decimalMultiply(row.cost, row.holding.quantity) : null));
  const cost = costTotal && quantity && decimalCompare(quantity, "0") !== 0 ? decimalDivide(costTotal, quantity) : null;
  return { key, parts, holding, quantity, cost,
    label: holding?.symbol ?? assetSourceDisplayName(source),
    value: sumKnown(parts.map(row => row.value)),
    profit: sumKnown(parts.map(row => row.profit)),
    price: parts.every(row => row.price === price) ? price : null,
    sources: Array.from(new Map(parts.map(row => [row.source.id, row.source])).values()),
  };
}

export type HoldingGroup = ReturnType<typeof groupPositions>[number];

// 复用同一分组规则，账户下的多个产品分区只占一行。
export function holdingAccounts(group: HoldingGroup) {
  const accounts = new Map<string, Position[]>();
  for (const row of group.parts) {
    const id = row.source.id;
    if (!accounts.has(id)) accounts.set(id, []);
    accounts.get(id)!.push(row);
  }
  return Array.from(accounts.values(), parts => summarizePosition(group.key, parts));
}

export type HoldingScope = { kind: "all" | "filtered" } | { kind: "account"; id: string };

export function holdingFocus(all: HoldingGroup, entry: HoldingGroup, scope?: HoldingScope) {
  const accounts = holdingAccounts(all);
  const filtered = entry.parts.length < all.parts.length &&
    (entry.sources.length > 1 || accounts.find(row => row.sources[0].id === entry.sources[0].id)?.parts.length !== entry.parts.length)
    ? entry : undefined;
  const initial: HoldingScope = filtered ? { kind: "filtered" } :
    entry.sources.length === 1 ? { kind: "account", id: entry.sources[0].id } : { kind: "all" };
  const selected = scope ?? initial;
  const current = selected.kind === "account" ? accounts.find(row => row.sources[0].id === selected.id)
    : selected.kind === "filtered" ? filtered : all;
  return { accounts, filtered, current: current ?? entry, selected: current ? selected : initial };
}
