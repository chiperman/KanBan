import { decimalSubtract } from "@/domain/decimal";
import { assetClassTrendObservation } from "@/domain/daily-asset-snapshots";
import type { PortfolioObservation } from "@/domain/investment-performance";
import type { ReportingCurrency } from "@/domain/valuation";
import type { AssetTrendClass, DailyAssetTrendObservation, ImportedAssetSourceHistoryObservation } from "@/domain/asset-history";

export type InvestmentPerformanceIntervalPreset =
  | "7d"
  | "month-to-date"
  | "1m"
  | "6m"
  | "year-to-date"
  | "1y"
  | "all"
  | "custom";

export type InvestmentPerformanceCustomRange = {
  endDay: string;
  startDay: string;
};

export type InvestmentPerformanceAssetScope = "portfolio" | AssetTrendClass;
export type InvestmentPerformanceTrendStatus =
  | "complete"
  | "incomplete"
  | "expired";

export interface InvestmentPerformanceTrendProjection {
  days: string[];
  end: PortfolioObservation | null;
  endDay: string | null;
  incompleteCount: number;
  intervalAssetChange: string | null;
  missingCount: number;
  points: Array<{
    amount: string | null;
    day: string;
    observed: boolean;
    observedAt: string | null;
    status: InvestmentPerformanceTrendStatus;
  }>;
  start: PortfolioObservation | null;
  startDay: string | null;
  unavailableCount: number;
}

type TrendValueObservation = Pick<
  DailyAssetTrendObservation,
  "capturedAt" | "complete" | "status" | "total"
>;

const DAY_MS = 86_400_000;

function dayAtMonthOffset(day: string, offset: number): string {
  const [year, month, date] = day.split("-").map(Number);
  const targetMonth = new Date(Date.UTC(year, month - 1 + offset, 1));
  const targetYear = targetMonth.getUTCFullYear();
  const targetMonthIndex = targetMonth.getUTCMonth();
  const lastDate = new Date(
    Date.UTC(targetYear, targetMonthIndex + 1, 0),
  ).getUTCDate();
  return new Date(
    Date.UTC(targetYear, targetMonthIndex, Math.min(date, lastDate)),
  ).toISOString().slice(0, 10);
}

export function calendarTrendRange(
  preset: "month-to-date" | "year-to-date" | "previous-month" | "previous-year",
  currentDay: string,
): InvestmentPerformanceCustomRange {
  const startOfPeriod = (day: string) => preset === "month-to-date" || preset === "previous-month"
    ? `${day.slice(0, 7)}-01` : `${day.slice(0, 4)}-01-01`;
  const endDay = preset === "previous-month" || preset === "previous-year"
    ? new Date(Date.parse(startOfPeriod(currentDay)) - DAY_MS).toISOString().slice(0, 10)
    : currentDay;
  return { startDay: startOfPeriod(endDay), endDay };
}

export function trendRangeBounds(
  preset: InvestmentPerformanceIntervalPreset,
  currentDay: string,
  firstTrendDay?: string,
  customRange?: InvestmentPerformanceCustomRange | null,
): InvestmentPerformanceCustomRange | null {
  if (preset === "custom") {
    return customRange && customRange.startDay <= customRange.endDay && customRange.endDay <= currentDay
      ? customRange : null;
  }
  if (preset === "all") {
    return firstTrendDay && firstTrendDay <= currentDay ? { startDay: firstTrendDay, endDay: currentDay } : null;
  }
  if (preset === "month-to-date" || preset === "year-to-date") {
    return calendarTrendRange(preset, currentDay);
  }
  const startDay = preset === "7d"
    ? new Date(Date.parse(currentDay) - 6 * DAY_MS).toISOString().slice(0, 10)
    : dayAtMonthOffset(currentDay, preset === "1m" ? -1 : preset === "6m" ? -6 : -12);
  return { startDay, endDay: currentDay };
}

export function rangeDays(
  preset: InvestmentPerformanceIntervalPreset,
  currentDay: string,
  firstTrendDay: string | undefined,
  customRange?: InvestmentPerformanceCustomRange | null,
): string[] {
  const range = trendRangeBounds(preset, currentDay, firstTrendDay, customRange);
  if (!range) return [];
  const end = Date.parse(range.endDay);
  const days: string[] = [];
  for (let time = Date.parse(range.startDay); time <= end; time += DAY_MS) {
    days.push(new Date(time).toISOString().slice(0, 10));
  }
  return days;
}

type TrendInput = {
  currency: ReportingCurrency;
  customRange?: InvestmentPerformanceCustomRange | null;
  currentDay: string;
  preset: InvestmentPerformanceIntervalPreset;
  trendObservations: DailyAssetTrendObservation[];
};

function projectTrend(
  input: TrendInput,
  observationDays: Iterable<string>,
  observationOn: (day: string) => TrendValueObservation | null | undefined,
): InvestmentPerformanceTrendProjection {
  let firstDay: string | undefined;
  for (const day of observationDays) {
    if (!firstDay || day < firstDay) firstDay = day;
  }
  const days = rangeDays(input.preset, input.currentDay, firstDay, input.customRange);
  let start: PortfolioObservation | null = null;
  let end: PortfolioObservation | null = null;
  let startDay: string | null = null;
  let endDay: string | null = null;
  let missingCount = 0;
  let incompleteCount = 0;
  let unavailableCount = 0;
  const points: InvestmentPerformanceTrendProjection["points"] = [];
  for (const day of days) {
    const row = observationOn(day);
    if (!row) {
      missingCount++;
      points.push({ day, observed: false, status: "incomplete", observedAt: null, amount: null });
      continue;
    }
    const status = row.status ?? (row.complete ? "complete" : "incomplete");
    const amount = row.total[input.currency] ?? null;
    points.push({ day, observed: true, status, observedAt: row.capturedAt, amount });
    if (status !== "complete") incompleteCount++;
    if (amount === null) unavailableCount++;
    if (status === "complete" && amount !== null) {
      end = { amount, complete: true, observedAt: row.capturedAt };
      endDay = day;
      start ??= end;
      startDay ??= day;
    }
  }
  return {
    days, points, start, startDay, end, endDay, missingCount, incompleteCount, unavailableCount,
    intervalAssetChange: start && end ? decimalSubtract(end.amount, start.amount) : null,
  };
}

function scopedObservation(
  observation: DailyAssetTrendObservation,
  assetScope: InvestmentPerformanceAssetScope,
): TrendValueObservation | null {
  if (assetScope === "portfolio") return observation;
  const assetClassObservation = assetClassTrendObservation(observation, assetScope);
  return assetClassObservation === null
    ? null
    : {
        ...assetClassObservation,
        capturedAt: observation.capturedAt,
      };
}

export function projectInvestmentPerformanceTrend(input: TrendInput & {
  assetScope: InvestmentPerformanceAssetScope;
}) {
  const byDay = new Map(input.trendObservations.map(row => [row.day, row]));
  return projectTrend(input, byDay.keys(), day => {
    const row = byDay.get(day);
    return row && scopedObservation(row, input.assetScope);
  });
}

/**
 * 投影单一来源的实际历史。长桥已结束日采用官方逐日资产，其余系统观测覆盖同日外部补录值；
 * 补录数据始终局限在该来源历史，绝不进入组合或分类投影。
 */
export function projectAssetSourceHistoryTrend(input: TrendInput & {
  importedSourceHistoryObservations: ImportedAssetSourceHistoryObservation[];
  sourceId: string;
}) {
  const byDay = new Map<string, TrendValueObservation>(
    input.importedSourceHistoryObservations
      .filter((observation) => observation.sourceId === input.sourceId)
      .map((observation) => [observation.day, observation]),
  );
  for (const observation of input.trendObservations) {
    const source = observation.sources.find(row => row.sourceId === input.sourceId);
    if (source) byDay.set(observation.day, source);
  }
  for (const observation of input.importedSourceHistoryObservations) {
    if (observation.sourceId === input.sourceId && observation.kind === "longbridge" && observation.day < input.currentDay) {
      byDay.set(observation.day, observation);
    }
  }
  return projectTrend(input, byDay.keys(), day => byDay.get(day));
}
