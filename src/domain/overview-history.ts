import { compareObservationTimes, type DailyAssetTrendObservation } from "@/domain/asset-history";
import { hasDailyAmount } from "@/domain/daily-asset-snapshots";
import type { BookMember } from "@/domain/source-investment-book";
import { totalAssetTrendPoints, totalAssetTrendStatus } from "@/domain/total-asset-trend";
import type { ReportingCurrency } from "@/domain/valuation";

export function hasValuedTotal(point: Pick<DailyAssetTrendObservation, "status" | "total">) {
  return point.status !== "expired" && hasDailyAmount(point.total);
}

// 只用早于今天的实际完整观测。各币种独立取值，同日按采集时刻决定。
export function priorBalances(observations: DailyAssetTrendObservation[], currentDay: string) {
  function previous(currency: ReportingCurrency) {
    let prior: DailyAssetTrendObservation | null = null;
    for (const row of observations) {
      if (row.day >= currentDay || totalAssetTrendStatus(row, currency) !== "complete") continue;
      if (!prior || row.day > prior.day ||
          (row.day === prior.day && compareObservationTimes(row.capturedAt, prior.capturedAt) > 0)) prior = row;
    }
    return prior && {
      day: prior.day,
      amount: prior.total[currency]!,
      sources: prior.sources.map(({ sourceId, complete, status, total }) =>
        [sourceId, complete && (status ?? "complete") === "complete" ? total[currency] ?? null : null] as const),
    };
  }
  return { USD: previous("USD"), HKD: previous("HKD"), CNY: previous("CNY") };
}

export function prepareOverviewTrend(
  observations: DailyAssetTrendObservation[], currentDay: string, members: BookMember[] = [],
) {
  const points = totalAssetTrendPoints(observations, members);
  const todayRows = observations.filter(row => row.day === currentDay);
  const prior = priorBalances(observations, currentDay);
  function endpoints(currency: ReportingCurrency) {
    let today: DailyAssetTrendObservation | null = null;
    const firstDay = points.find(point => point.total[currency] != null || hasValuedTotal(point) ||
      (point.day < currentDay && point.carry?.[currency] != null))?.day;
    for (const row of todayRows) {
      if (totalAssetTrendStatus(row, currency) !== "complete") continue;
      if (!today || compareObservationTimes(row.capturedAt, today.capturedAt) > 0) today = row;
    }
    return {
      firstDay,
      prior: prior[currency],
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
