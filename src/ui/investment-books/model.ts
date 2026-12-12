import { compareObservationTimes } from "@/domain/asset-history";
import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import { createManualRecordLookup, type ManualAssetRecord } from "@/domain/manual-asset-records";
import { createBookCarryLimit } from "@/domain/source-investment-book";
import { signedFundingAmount } from "@/domain/investment-cashflows";
import { decimalAdd, decimalCompare, decimalMultiply } from "@/domain/decimal";
import {
  manualRecordsForBook,
  type analyzeInvestmentBook, type BookRecord,
  type projectInvestmentBook,
  type createInvestmentBookIntervalAnalyzer,
} from "@/domain/investment-books";
import { rangeDays } from "@/domain/investment-performance-trend";
import type { AssetTrendEvent } from "@/ui/asset-trend-chart";
import { longbridgeOriginalFundingAmount } from "@/ui/investment-book-record-amount";

import { labels, type InvestmentBookSource } from "./shared";

import type { AssetTrendRangeSelection } from "@/ui/asset-trend-panel";

export type BookLedger = ReturnType<typeof projectInvestmentBook>;
export type BookAnalysis = ReturnType<typeof analyzeInvestmentBook>;

export function buildBookRange({
  analysis,
  currentDay,
  trendRange,
}: {
  analysis: BookAnalysis;
  currentDay: string;
  trendRange: Pick<AssetTrendRangeSelection, "preset" | "customRange">;
}) {
  const days = rangeDays(
    trendRange.preset,
    currentDay,
    analysis.firstTrendDay ?? undefined,
    trendRange.customRange,
  );
  const isInterval = trendRange.preset !== "all";
  const startDay = days[0] ?? currentDay;
  const endDay = days.at(-1) ?? currentDay;
  return {
    days,
    isInterval,
    startDay,
    endDay,
  };
}

function orderedFunding(records: BookRecord[]) {
  return records
    .filter((row): row is BookRecord & { kind: AssetTrendEvent["kind"] } => row.kind !== "valuation")
    .sort((a, b) => a.day.localeCompare(b.day) ||
      Number(b.kind === "opening") - Number(a.kind === "opening") ||
      compareObservationTimes(a.recordedAt, b.recordedAt) || a.id.localeCompare(b.id));
}

export function buildBookChartFunding(records: BookRecord[]) {
  const rows = orderedFunding(records);
  const byDay = new Map<string, AssetTrendEvent[]>();
  for (const record of rows) {
    const events = byDay.get(record.day) ?? [];
    const originalAmount = longbridgeOriginalFundingAmount(record);
    events.push({
      amount: record.amount,
      currency: record.currency,
      kind: record.kind,
      ...(originalAmount ? { originalAmount } : {}),
    });
    byDay.set(record.day, events);
  }

  return { rows, byDay };
}

/**
 * Before the first real valuation, cumulative book funding can provide a
 * visual capital line. It is deliberately kept out of BookAnalysis so it
 * cannot affect profit, return, summaries, or benchmark comparisons.
 */
function buildBookInferredTotals(analysis: BookAnalysis, days: readonly string[], rows: readonly BookRecord[]) {
  const totals = new Map<string, string>();
  const range = analysis.fundingProjection;
  if (!range || (range.until && days[0] >= range.until)) return totals;
  let total = "0";
  let rowIndex = 0;
  let hasFunding = false;

  for (const day of days) {
    if (range.until && day >= range.until) break;
    while (rowIndex < rows.length && rows[rowIndex].day <= day) {
      total = decimalAdd(total, signedFundingAmount(rows[rowIndex]));
      hasFunding = true;
      rowIndex += 1;
    }
    if (hasFunding) totals.set(day, total);
  }
  return totals;
}

export function buildBookChartPoints({
  days,
  isInterval,
  startDay,
  analysis,
  analyzeInterval,
  curve,
  funding,
}: Pick<ReturnType<typeof buildBookRange>, "days" | "isInterval" | "startDay"> & {
  analysis: BookAnalysis;
  analyzeInterval: ReturnType<typeof createInvestmentBookIntervalAnalyzer>;
  curve: "return" | "total";
  funding: ReturnType<typeof buildBookChartFunding>;
}) {
  const pointMap = new Map(analysis.points.map((row) => [row.day, row]));
  const inferredTotals = curve === "total" ? buildBookInferredTotals(analysis, days, funding.rows) : null;
  const manualOn = curve === "total" && !analysis.book.automatic ? createManualRecordLookup(analysis.points) : null;
  const carryLimit = manualOn && createBookCarryLimit(analysis.members);
  const points = days.map((day) => {
    const row = pointMap.get(day);
    const previous = !row && manualOn?.(day);
    const until = previous && carryLimit?.(previous.day);
    const manual = previous && previous.total !== null && (!until || day < until) ? previous : null;
    const estimate = curve === "total" ? row?.estimate : undefined;
    const inferred = row?.total == null && estimate === undefined && inferredTotals?.has(day);
    let amount = row?.total ?? estimate ?? manual?.total ?? inferredTotals?.get(day) ?? null;
    if (curve === "return") {
      const periodReturn = isInterval
        ? days.length > 1 &&
          day === startDay &&
          row?.total != null &&
          row.netInvestment != null &&
          decimalCompare(row.total, "0") > 0
          ? "0"
          : analyzeInterval(day).returnRatio
        : (row?.returnRatio ?? null);
      amount = periodReturn === null ? null : decimalMultiply(periodReturn, "100");
    }
    return {
      day,
      amount,
      events: funding.byDay.get(day),
      inferred: inferred || undefined,
      manualRecordDay: manual?.day,
      observed: !!row && !inferred && estimate === undefined,
      status: estimate !== undefined ? "expired" as const
        : inferred || amount == null ? "incomplete" as const : "complete" as const,
    };
  });

  return points;
}

export function buildBookTimeline(
  analysis: BookLedger, manualRecords: ManualAssetRecord[], sources: InvestmentBookSource[], unresolved: boolean,
) {
  const notes = new Map<string, string>();
  if (!analysis.book.automatic) {
    const names = new Map(sources.map(source => [source.id, assetSourceDisplayName(source)]));
    for (const { day, sourceId, note } of manualRecordsForBook(analysis.members, manualRecords)) {
      if (!note) continue;
      const name = names.get(sourceId);
      const text = name && analysis.members.length > 1 ? `${name}，${note}` : note;
      const previous = notes.get(day);
      notes.set(day, previous ? `${previous}\n${text}` : text);
    }
  }
  let total: string | null = null;
  const funding = orderedFunding(analysis.records).map(row => {
    if (row.kind === "opening") total = unresolved ? null : row.amount;
    else if (row.currency !== analysis.book.currency) total = null;
    else if (total !== null) total = decimalAdd(total, signedFundingAmount(row));
    return {
      key: row.id,
      day: row.day,
      label: labels[row.kind],
      kind: row.kind,
      amount: row.amount,
      depositTotal: total,
      basis: row.origin === "statement"
        ? row.currency === analysis.book.currency ? "长桥结单" : "长桥结单，待补当日汇率"
        : row.origin === "import" ? "导入历史" : row.origin === "legacy" ? "旧资金原件" : "手动记录",
      record: row,
      note: row.note,
    };
  });
  return [
    ...analysis.valuations.map((point) => ({
      key: `asset:${point.day}`,
      day: point.day,
      label: "资产金额",
      kind: "valuation" as const,
      amount: point.amount ?? point.estimate ?? null,
      basis: point.basis,
      assetAction: point.assetAction,
      record: point.record,
      note: notes.has(point.day)
        ? [point.record?.note, notes.get(point.day)].filter(Boolean).join("\n")
        : point.record?.note ?? "",
    })),
    ...funding.reverse(),
  ].sort((a, b) => b.day.localeCompare(a.day));
}
