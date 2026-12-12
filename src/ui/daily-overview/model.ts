import { decimalSubtract } from "@/domain/decimal";
import {
  longbridgeReferenceRates,
  type PortfolioObservation,
} from "@/domain/investment-performance";
import { rangeDays } from "@/domain/investment-performance-trend";
import type { BookMember } from "@/domain/source-investment-book";
import { totalAssetTrendPoints, totalAssetTrendStatus } from "@/domain/total-asset-trend";
import {
  buildTotalValuation,
  convertCurrencyAmount,
  type ReportingCurrency,
} from "@/domain/valuation";
import type { DailyAssetTrendObservation } from "@/server/ports";
import type { AssetTrendChartPoint } from "@/ui/asset-trend/shared";
import { formatShanghaiDayLabel } from "@/ui/shanghai-date-time";

import type { AssetTrendRangeSelection } from "@/ui/asset-trend-panel";
import type { OverviewSource } from "./sources-model";

export function prepareOverviewTrend(
  observations: DailyAssetTrendObservation[], currentDay: string, members: BookMember[] = [],
) {
  const points = totalAssetTrendPoints(observations, members);
  function endpoints(currency: ReportingCurrency) {
    let prior: DailyAssetTrendObservation | null = null;
    let today: DailyAssetTrendObservation | null = null;
    const firstDay = points.find(point => point.total[currency] != null ||
      (point.day < currentDay && point.carry?.[currency] != null))?.day;
    for (const row of observations) {
      if (totalAssetTrendStatus(row, currency) !== "complete") continue;
      if (row.day === currentDay && (!today || row.capturedAt > today.capturedAt)) today = row;
      if (row.day < currentDay && (!prior || row.day > prior.day ||
          (row.day === prior.day && row.capturedAt > prior.capturedAt))) prior = row;
    }
    return { prior, today, firstDay };
  }
  return {
    USD: endpoints("USD"), CNY: endpoints("CNY"), HKD: endpoints("HKD"),
    points,
  };
}

export type OverviewTrend = ReturnType<typeof prepareOverviewTrend>;

function daysBetweenShanghaiDays(startDay: string, endDay: string): number {
  const start = Date.parse(`${startDay}T00:00:00.000Z`);
  const end = Date.parse(`${endDay}T00:00:00.000Z`);
  return Math.round((end - start) / 86_400_000);
}

export function buildOverviewTotal({
  currency,
  currentObservedAt,
  longbridgeRates,
  recordedSources,
  usdValuation,
  usdValuationComplete,
}: {
  currency: ReportingCurrency;
  currentObservedAt: string;
  longbridgeRates: ReturnType<typeof longbridgeReferenceRates>;
  recordedSources: OverviewSource[];
  usdValuation: ReturnType<typeof buildTotalValuation>;
  usdValuationComplete: boolean;
}) {
  // 比较与收益仍要求新鲜数据，不与总额估值完整性共用展示判断。
  const complete =
    usdValuationComplete &&
    usdValuation.expiredCount === 0 &&
    recordedSources.every(
      (source) => source.lifecycle !== "disconnected" && source.sync.status === "current",
    );
  if (usdValuation.amount === null) return null;
  const amount = currency === "USD"
    ? usdValuation.amount
    : convertCurrencyAmount(usdValuation.amount, "USD", currency, longbridgeRates);
  return amount === null ? null : { amount, complete, observedAt: currentObservedAt };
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
  recordedSources: OverviewSource[];
}) {
  const { today: recordedTodayObservation, prior: priorObservation } = history[currency];
  const recordedTodayTotal = recordedTodayObservation?.total[currency] ?? null;
  const changeEndpoint = current?.complete
    ? current
    : recordedTodayObservation !== null && recordedTodayTotal !== null
      ? {
          amount: recordedTodayTotal,
          complete: true,
          observedAt: recordedTodayObservation.capturedAt,
        }
      : null;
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
  const comparisonTotal = priorObservation?.total[currency];
  const changeSourceIds = new Set(
    current?.complete
      ? recordedSources.map((source) => source.id)
      : recordedTodayObservation?.sources.map((source) => source.sourceId),
  );
  const hasSameSourceScope =
    priorObservation !== null &&
    changeSourceIds.size === priorObservation.sources.length &&
    priorObservation.sources.every((source) => changeSourceIds.has(source.sourceId));
  const todayChange =
    changeEndpoint !== null && hasSameSourceScope && comparisonTotal != null
      ? decimalSubtract(changeEndpoint.amount, comparisonTotal)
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

export function buildOverviewTrend({
  currency,
  current,
  currentDay,
  currentValuationComplete,
  priorObservation,
  retainsPriorSourceValues,
  history,
  trendRange,
}: {
  currency: ReportingCurrency;
  current: PortfolioObservation | null;
  currentDay: string;
  currentValuationComplete: boolean;
  priorObservation: DailyAssetTrendObservation | null;
  retainsPriorSourceValues: boolean;
  history: OverviewTrend;
  trendRange: Pick<AssetTrendRangeSelection, "preset" | "customRange">;
}) {
  const priorAmount = priorObservation?.total[currency];
  const tooltipReference: AssetTrendChartPoint["tooltipReference"] = current !== null
    ? {
        amount: current.amount,
        status: currentValuationComplete
          ? retainsPriorSourceValues ? "expired" : "complete"
          : "incomplete",
      }
    : priorObservation !== null && priorAmount != null
      ? { amount: priorAmount, status: "complete", day: priorObservation.day }
      : undefined;
  const firstTrendDay = history[currency].firstDay ?? (tooltipReference ? currentDay : undefined);
  const days = rangeDays(trendRange.preset, currentDay, firstTrendDay, trendRange.customRange);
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
    return {
      day,
      amount: actual,
      observed: observation !== undefined,
      status: observation ? totalAssetTrendStatus(observation, currency) : "incomplete",
      tooltipReference: day === currentDay && actual === null ? tooltipReference : undefined,
    };
  });
  return {
    firstDay: firstTrendDay,
    points,
  };
}
