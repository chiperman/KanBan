import { decimalSubtract } from "@/domain/decimal";
import { hasCurrentAssetBalance, hasDailyAmount, shanghaiDay } from "@/domain/daily-asset-snapshots";
import type { WorkbenchSource } from "@/domain/asset-sources";
import type { PortfolioObservation } from "@/domain/investment-performance";
import { rangeDays } from "@/domain/investment-performance-trend";
import type { BookMember } from "@/domain/source-investment-book";
import { totalAssetTrendPoints, totalAssetTrendStatus } from "@/domain/total-asset-trend";
import type { ReportingCurrency, TotalValuation } from "@/domain/valuation";
import { compareObservationTimes, type DailyAssetTrendObservation } from "@/domain/asset-history";
import { missingRateLabel, trendRateMessages, type AssetTrendChartPoint } from "@/ui/asset-trend/shared";
import { formatShanghaiDayLabel } from "@/ui/shanghai-date-time";

import type { AssetTrendRangeSelection } from "@/ui/asset-trend-panel";

function hasValuedTotal(point: Pick<DailyAssetTrendObservation, "status" | "total">) {
  return point.status !== "expired" && hasDailyAmount(point.total);
}

export function prepareOverviewTrend(
  observations: DailyAssetTrendObservation[], currentDay: string, members: BookMember[] = [],
) {
  const points = totalAssetTrendPoints(observations, members);
  function endpoints(currency: ReportingCurrency) {
    let prior: DailyAssetTrendObservation | null = null;
    let today: DailyAssetTrendObservation | null = null;
    const firstDay = points.find(point => point.total[currency] != null || hasValuedTotal(point) ||
      (point.day < currentDay && point.carry?.[currency] != null))?.day;
    for (const row of observations) {
      if (totalAssetTrendStatus(row, currency) !== "complete") continue;
      if (row.day === currentDay && (!today || compareObservationTimes(row.capturedAt, today.capturedAt) > 0)) today = row;
      if (row.day < currentDay && (!prior || row.day > prior.day ||
          (row.day === prior.day && compareObservationTimes(row.capturedAt, prior.capturedAt) > 0))) prior = row;
    }
    return {
      firstDay,
      prior: prior && {
        day: prior.day,
        amount: prior.total[currency]!,
        sources: prior.sources.map(({ sourceId, complete, status, total }) =>
          [sourceId, complete && (status ?? "complete") === "complete" ? total[currency] ?? null : null] as const),
      },
      today: today && {
        observation: { amount: today.total[currency]!, complete: true, observedAt: today.capturedAt },
        sourceIds: today.sources.map(source => source.sourceId),
      },
    };
  }
  return {
    USD: endpoints("USD"), CNY: endpoints("CNY"), HKD: endpoints("HKD"),
    points,
  };
}

export type OverviewTrend = ReturnType<typeof prepareOverviewTrend>;
export type OverviewPrior = OverviewTrend[ReportingCurrency]["prior"];

function daysBetweenShanghaiDays(startDay: string, endDay: string): number {
  const start = Date.parse(`${startDay}T00:00:00.000Z`);
  const end = Date.parse(`${endDay}T00:00:00.000Z`);
  return Math.round((end - start) / 86_400_000);
}

export function buildOverviewTotal({
  currentObservedAt,
  recordedSources,
  valuation,
}: {
  currentObservedAt: string;
  recordedSources: WorkbenchSource[];
  valuation: TotalValuation;
}): PortfolioObservation | null {
  if (valuation.amount === null || valuation.missingConversion) return null;
  const day = shanghaiDay(currentObservedAt);
  const complete = !valuation.incomplete && valuation.expiredCount === 0 &&
    recordedSources.every(source => hasCurrentAssetBalance(source, day));
  return { amount: valuation.amount, complete, observedAt: currentObservedAt };
}

export function compareOverviewObservations({
  currency,
  currentDay,
  current,
  history,
  recordedSources,
}: {
  currency: ReportingCurrency;
  currentDay: string;
  current: PortfolioObservation | null;
  history: OverviewTrend;
  recordedSources: WorkbenchSource[];
}) {
  const { today, prior: priorObservation } = history[currency];
  const changeEndpoint = current?.complete ? current : today?.observation ?? null;
  const usesRecordedTodayObservation = !current?.complete && changeEndpoint !== null;
  const daysSincePriorObservation =
    priorObservation === null ? null : daysBetweenShanghaiDays(priorObservation.day, currentDay);
  const intervalFallback = daysSincePriorObservation !== null && daysSincePriorObservation > 1;
  const sourceComparisonLabel =
    priorObservation === null
      ? "前值"
      : intervalFallback
        ? formatShanghaiDayLabel(priorObservation.day)
        : "昨日";
  const changeSourceIds = new Set(current?.complete ? recordedSources.map(source => source.id) : today?.sourceIds);
  const hasSameSourceScope =
    priorObservation !== null &&
    changeSourceIds.size === priorObservation.sources.length &&
    priorObservation.sources.every(([sourceId]) => changeSourceIds.has(sourceId));
  const todayChange =
    changeEndpoint !== null && hasSameSourceScope
      ? decimalSubtract(changeEndpoint.amount, priorObservation.amount)
      : null;

  return {
    changeEndpoint,
    usesRecordedTodayObservation,
    priorObservation,
    daysSincePriorObservation,
    intervalFallback,
    sourceComparisonLabel,
    todayChange,
  };
}

export function prepareOverviewRange({
  currency, currentDay, history, trendRange, hasCurrent,
}: {
  currency: ReportingCurrency;
  currentDay: string;
  history: OverviewTrend;
  trendRange: Pick<AssetTrendRangeSelection, "preset" | "customRange">;
  hasCurrent: boolean;
}) {
  const { prior, firstDay } = history[currency];
  const hasReference = hasCurrent || prior !== null;
  const firstTrendDay = firstDay ?? (hasReference ? currentDay : undefined);
  const days = rangeDays(trendRange.preset, currentDay, firstTrendDay, trendRange.customRange);
  const missingRateDays = new Set<string>();
  let index = -1;
  const points = days.map((day): AssetTrendChartPoint => {
    while (history.points[index + 1]?.day <= day) index++;
    const latest = history.points[index];
    const observation = latest?.day === day ? latest : undefined;
    const actual = observation?.total[currency] ?? null;
    const estimate = day < currentDay && latest && (!latest.until || day < latest.until)
      ? (latest.carry ?? latest.total)[currency] : null;
    if (actual === null && estimate != null) {
      return { day, amount: estimate, observed: false, status: "expired" };
    }
    if (actual === null && observation && hasValuedTotal(observation) && !(day === currentDay && hasReference)) {
      missingRateDays.add(day);
      return { day, amount: null, observed: true, status: "incomplete", unavailableLabel: missingRateLabel(day) };
    }
    return {
      day,
      amount: actual,
      observed: observation !== undefined,
      status: observation ? totalAssetTrendStatus(observation, currency) : "incomplete",
    };
  });
  const last = points.at(-1);
  // 只在缺少当天观测时显示当前参考值，不把报价写成历史实点。
  const reference = last?.day === currentDay && last.amount === null && hasReference;
  const range = {
    firstDay: firstTrendDay, points,
    emptyMessage: reference ? undefined : trendRateMessages(missingRateDays, points, currency).emptyMessage,
  };
  return (current: PortfolioObservation | null, complete: boolean) => {
    if (!reference) return range;
    const tooltipReference: AssetTrendChartPoint["tooltipReference"] = current
      ? { amount: current.amount, status: complete ? current.complete ? "complete" : "expired" : "incomplete" }
      : prior ? { amount: prior.amount, status: "complete", day: prior.day } : undefined;
    return { ...range, points: points.with(-1, { ...last, tooltipReference }) };
  };
}
