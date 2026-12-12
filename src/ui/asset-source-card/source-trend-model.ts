import { sourceTrendObservationStatus } from "@/domain/daily-trend-observations";
import { createManualRecordLookup } from "@/domain/manual-asset-records";
import { convertCurrencyAmount, matchingManualTotals, type ReportingCurrency } from "@/domain/valuation";
import type { DailyAssetTrendObservation } from "@/server/ports";
import type { AssetTrendChartPoint } from "@/ui/asset-trend-chart";
import type { AssetSourceView } from "./types";

type ManualTrendRecord = NonNullable<AssetSourceView["trendHistory"]>["records"][number];

export function assetSourceTrendModel({
  history,
  isManual,
  manualRecords,
  reportingCurrency,
  sourceId,
  trendDays,
}: {
  history: readonly DailyAssetTrendObservation[];
  isManual: boolean;
  manualRecords: readonly ManualTrendRecord[];
  reportingCurrency: ReportingCurrency;
  sourceId: string;
  trendDays: readonly string[];
}) {
  const sourceByDay = new Map<string, DailyAssetTrendObservation["sources"][number]>();
  const ratesByDay = isManual ? new Map<string, DailyAssetTrendObservation["exchangeRates"]>() : null;
  for (const snapshot of history) {
    const source = snapshot.sources.find(row => row.sourceId === sourceId);
    if (source) sourceByDay.set(snapshot.day, source);
    ratesByDay?.set(snapshot.day, snapshot.exchangeRates);
  }
  const recordOn = isManual ? createManualRecordLookup(manualRecords) : null;
  const points = trendDays.map((day): AssetTrendChartPoint => {
    if (recordOn) {
      const record = recordOn(day);
      if (record === undefined || (record.until && record.until <= day)) {
        return {
          day,
          amount: null,
          observed: false,
          status: "incomplete",
        };
      }
      const amount = record.amount === null ? null : record.currency === reportingCurrency
        ? record.amount
        : matchingManualTotals(record, sourceByDay.get(record.day)?.total)?.[reportingCurrency] ?? convertCurrencyAmount(
          record.amount,
          record.currency,
          reportingCurrency,
          ratesByDay?.get(record.day) ?? [],
        );
      return {
        day,
        amount,
        manualRecordDay: record.day,
        observed: record.day === day,
        status: amount === null ? "incomplete" : "complete",
      };
    }
    const observation = sourceByDay.get(day);
    return {
      day,
      amount: observation?.total[reportingCurrency] ?? null,
      observed: observation !== undefined,
      status: observation === undefined
        ? "incomplete"
        : sourceTrendObservationStatus(observation),
    };
  });
  let missing = 0;
  let unavailable = 0;
  let abnormal = 0;
  for (const point of points) {
    if (!isManual && !point.observed) missing++;
    else if (point.amount === null) {
      if (sourceByDay.has(point.day)) unavailable++;
    } else if (point.status !== "complete") abnormal++;
  }
  const limits = [
    abnormal && `${abnormal} 天不完整或过期`,
    unavailable && `${unavailable} 天未估值`,
  ].filter(Boolean).join("，");
  const notice = [
    isManual ? "手工记录" : missing && `缺少 ${missing} 天观测`,
    limits && `数据受限：${limits}`,
  ].filter(Boolean).join("，");
  return { points, notice };
}
