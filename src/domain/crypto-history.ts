import type { CryptoHistoryBasis, CryptoHistoryEvidence, DailyAssetSourceSnapshot, DailyAssetTrendObservation, ImportedAssetSourceHistoryObservation } from "@/domain/asset-history";
import { shanghaiDay, sourceTrendClassTotals, withDailyConversions } from "@/domain/daily-asset-snapshots";
import type { ScopedObservations } from "@/domain/total-asset-trend";
import { decimalAdd, decimalSubtract } from "@/domain/decimal";
import { isBookMemberOnDay, type BookMember } from "@/domain/source-investment-book";

export const cryptoBasisLabel = {
  official: "官方日结", reconciled: "明细核对", observed: "已有记录", reconstructed: "流水重建", estimated: "估算",
} as const;
export type CryptoBasis = keyof typeof cryptoBasisLabel;
export const cryptoPriority = { official: 5, reconciled: 4, observed: 3, reconstructed: 2, estimated: 1 } as const;
export const cryptoHistoryFileLimit = 12 * 1024 * 1024;

export function verifiedCryptoBasis(basis?: CryptoBasis) {
  return basis === "official" || basis === "reconciled";
}

export function usableCryptoObservation(day: string, row?: DailyAssetSourceSnapshot) {
  return !!row?.complete && (row.status ?? "complete") === "complete" && row.total.USD != null &&
    Number.isFinite(Date.parse(row.capturedAt)) && shanghaiDay(row.capturedAt) === day;
}

export function preferSourceHistory(row: ImportedAssetSourceHistoryObservation, observed?: DailyAssetSourceSnapshot): DailyAssetSourceSnapshot | undefined {
  const { day, cryptoHistory, ...snapshot } = row;
  if (!cryptoHistory) return row.kind === "longbridge" ? snapshot : observed;
  if (observed && (observed.sourceId !== row.sourceId || observed.kind !== row.kind)) return observed;
  if (!verifiedCryptoBasis(cryptoHistory.basis) && usableCryptoObservation(day, observed)) return observed;
  return { ...snapshot, historyBasis: cryptoHistory.basis };
}

export type CryptoHistoryByDay = Map<string, Map<string, DailyAssetSourceSnapshot>>;

export function needsCryptoHistoryStart(member: BookMember) {
  return member.bookId === "crypto" && member.confirmed && member.fromDay === null;
}

// 旧账户没有计入日时，导入历史从该账户最早的依据开始。保留更早的原始观测，不改写账本归属。
export function cryptoHistoryMembers(members: BookMember[], history: ImportedAssetSourceHistoryObservation[],
  observations: DailyAssetTrendObservation[]) {
  if (!history.length || !members.some(needsCryptoHistoryStart)) return members;
  const first = new Map<string, string>();
  for (const row of history) {
    const start = first.get(row.sourceId);
    if (row.cryptoHistory && (!start || row.day < start)) first.set(row.sourceId, row.day);
  }
  for (const { day, sources } of observations) for (const { sourceId } of sources) {
    const start = first.get(sourceId);
    if (start && day < start) first.set(sourceId, day);
  }
  return members.map(member => {
    const fromDay = first.get(member.sourceId);
    if (!needsCryptoHistoryStart(member) || !fromDay) return member;
    return { ...member, fromDay };
  });
}

// 组合只校准实际观测要求的分项。账本还可在独立日期逐项核对，不向总览补造快照。
export function projectCryptoHistory(
  scoped: ScopedObservations, history: readonly ImportedAssetSourceHistoryObservation[], mode: "portfolio" | "book",
) {
  const byDay: CryptoHistoryByDay = new Map();
  const observations = new Map(scoped.map(row => [row.observation.day, row]));
  for (const item of history) {
    if (!item.cryptoHistory) continue;
    const { day, sourceId } = item;
    const existing = observations.get(day);
    if (mode === "portfolio" && (!existing?.expected.has(sourceId) || !item.complete)) continue;
    const observed = existing?.byId.get(sourceId);
    const selected = preferSourceHistory(item, observed);
    if (!selected || selected === observed) continue;
    let sources = byDay.get(day);
    if (!sources) byDay.set(day, sources = new Map(existing?.byId));
    const value = existing ? withDailyConversions(selected, existing.observation) : selected;
    sources.set(sourceId, mode === "portfolio" ? {
      ...value, assetClassTotals: sourceTrendClassTotals({ kind: item.kind, investmentBookId: "crypto" }, value),
    } : value);
  }
  return byDay;
}

export type CryptoHistorySource = {
  sourceId: string;
  label: string;
  kind: string;
  account: string;
};
export type CryptoHistoryDelta = {
  day: string;
  before: string | null;
  after: string | null;
  basis: CryptoBasis | null;
  reference?: string;
  reportedUsd?: string;
  candidate?: string;
  candidateBasis?: CryptoHistoryBasis;
  invalid?: boolean;
  bookBasis?: string;
};
export type CryptoHistorySeries = CryptoHistorySource & { member: BookMember; days: CryptoHistoryDelta[] };
export type CryptoHistoryReview = {
  series: CryptoHistorySeries[];
  totals: CryptoHistoryDelta[];
  revision: string;
  counts: {
    added: number; upgraded: number; retained: number; unchanged: number;
    filled: number; changed: number; kept: number;
  };
};
export type CryptoHistoryRow = CryptoHistoryEvidence & { day: string; usd: string };
export type CryptoHistoryDocument = {
  format: "kanban.crypto-history.v1";
  timezone: "Asia/Shanghai";
  currency: "USD";
  sources: (CryptoHistorySource & { days: CryptoHistoryRow[] })[];
};
export function cryptoTemplate(series: CryptoHistorySource[]): CryptoHistoryDocument {
  return { format: "kanban.crypto-history.v1", timezone: "Asia/Shanghai", currency: "USD",
    sources: series.map(({ sourceId, account, kind, label }) => ({ sourceId, account, kind, label, days: [] })) };
}

export function cryptoDifference(row: CryptoHistoryDelta) {
  return row.before !== null && row.after !== null ? decimalSubtract(row.after, row.before) : null;
}

export function combinedCryptoHistory(series: CryptoHistorySeries[], bookDays: string[] = []) {
  const days = new Map<string, CryptoHistoryDelta[]>();
  for (const day of bookDays) days.set(day, []);
  for (const source of series) for (const row of source.days) {
    if (!isBookMemberOnDay(source.member, row.day)) continue;
    if (!days.has(row.day)) days.set(row.day, []);
    if (!source.member.confirmed) continue;
    days.get(row.day)!.push(row);
  }
  return Array.from(days, ([day, rows]): CryptoHistoryDelta => {
    const expected = series.filter(source => isBookMemberOnDay(source.member, day)).length;
    const all = expected > 0 && rows.length === expected;
    const sum = (key: "before" | "after") => all && rows.every(row => row[key] !== null)
      ? decimalAdd(...rows.map(row => row[key]!)) : null;
    const after = sum("after");
    const weakest = rows.reduce<CryptoBasis>((basis, row) => row.basis &&
      cryptoPriority[row.basis] < cryptoPriority[basis] ? row.basis : basis, "official");
    const coverage = rows.filter(row => row.after !== null).length;
    return { day, before: sum("before"), after, basis: after === null ? null : weakest,
      reference: after === null && expected ? `已覆盖 ${coverage}/${expected} 个来源` : undefined };
  }).sort((a, b) => a.day.localeCompare(b.day));
}
