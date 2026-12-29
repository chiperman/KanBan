import type { DailyAssetSourceSnapshot, ImportedAssetSourceHistoryObservation } from "@/domain/asset-history";
import { sourceTrendClassTotals, withDailyConversions } from "@/domain/daily-asset-snapshots";
import { usableCryptoObservation, verifiedCryptoBasis } from "@/domain/crypto-history";
import type { ScopedObservations } from "@/domain/total-asset-trend";

export function preferSourceHistory(row: ImportedAssetSourceHistoryObservation, observed?: DailyAssetSourceSnapshot): DailyAssetSourceSnapshot | undefined {
  const { day, cryptoHistory, ...snapshot } = row;
  if (observed && (observed.sourceId !== row.sourceId || observed.kind !== row.kind)) return observed;
  if (row.marketClose === "pending") return observed ? { ...observed, marketClose: "pending" } : undefined;
  if (!cryptoHistory) return row.kind === "longbridge" ? snapshot : observed;
  if (!verifiedCryptoBasis(cryptoHistory.basis) && usableCryptoObservation(day, observed)) return observed;
  return { ...snapshot, historyBasis: cryptoHistory.basis };
}

export type SourceHistoryByDay = Map<string, Map<string, DailyAssetSourceSnapshot>>;

// 组合只校准实际观测要求的分项。账本还可在独立日期逐项核对，不向总览补造快照。
export function projectSourceHistory(
  scoped: ScopedObservations, history: readonly ImportedAssetSourceHistoryObservation[], mode: "portfolio" | "book",
) {
  const byDay: SourceHistoryByDay = new Map();
  const observations = new Map(scoped.map(row => [row.observation.day, row]));
  for (const item of history) {
    if (!item.cryptoHistory && !item.marketClose) continue;
    const { day, sourceId } = item;
    const existing = observations.get(day);
    if (mode === "portfolio" && (!existing?.expected.has(sourceId) || (!item.complete && item.marketClose !== "pending"))) continue;
    const observed = existing?.byId.get(sourceId);
    const selected = preferSourceHistory(item, observed);
    if (!selected && !(item.marketClose === "pending" && mode === "book")) continue;
    if (selected && selected === observed) continue;
    let sources = byDay.get(day);
    if (!sources) byDay.set(day, sources = new Map(existing?.byId));
    const snapshot = selected ?? item;
    const value = existing ? withDailyConversions(snapshot, existing.observation) : snapshot;
    sources.set(sourceId, mode === "portfolio" && item.marketClose !== "pending" ? {
      ...value, assetClassTotals: sourceTrendClassTotals({ kind: item.kind, investmentBookId: item.marketClose ? "us-stocks" : "crypto" }, value),
    } : value);
  }
  return byDay;
}
