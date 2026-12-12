import { sourceTrendObservationStatus, type TrendObservationStatus } from "@/domain/daily-trend-observations";
import { createManualRecordLookup, type ManualAssetRecord } from "@/domain/manual-asset-records";
import { historicalRecordTotals, type ReportingCurrency } from "@/domain/valuation";
import type { DailyAssetTrendObservation } from "@/server/ports";
import type { AssetTrendChartPoint } from "@/ui/asset-trend-chart";
import type { AssetSourceView } from "./types";

type ManualTrendRecord = Pick<ManualAssetRecord, "day" | "amount" | "currency">;

export type SourceTrendEntry = {
  day: string;
  status?: TrendObservationStatus;
  total: DailyAssetTrendObservation["total"];
};

export function prepareSourceTrend(
  sourceId: string,
  history: readonly DailyAssetTrendObservation[],
  manualRecords: readonly ManualAssetRecord[],
): SourceTrendEntry[] {
  const records = new Map<string, ManualAssetRecord>();
  for (const record of manualRecords) if (record.sourceId === sourceId) records.set(record.day, record);
  const entries: SourceTrendEntry[] = [];
  for (const { day, sources, exchangeRates } of history) {
    const source = sources.find(row => row.sourceId === sourceId);
    const record = records.get(day);
    const total = record ? historicalRecordTotals(record, exchangeRates, source?.total) : source?.total;
    if (total) entries.push({ day, total, status: source && sourceTrendObservationStatus(source) });
  }
  return entries;
}

export function assetSourceTrendModel({
  history,
  isManual,
  manualRecords,
  trendHistory,
  reportingCurrency,
  trendDays,
}: {
  history: readonly SourceTrendEntry[];
  isManual: boolean;
  manualRecords: readonly ManualTrendRecord[];
  trendHistory?: AssetSourceView["trendHistory"];
  reportingCurrency: ReportingCurrency;
  trendDays: readonly string[];
}) {
  const sourceByDay = new Map(history.map(row => [row.day, row]));
  const recordOn = isManual ? createManualRecordLookup(manualRecords) : null;
  const bookOn = trendHistory && createManualRecordLookup(trendHistory.records);
  const points = trendDays.map((day): AssetTrendChartPoint => {
    if (recordOn) {
      const own = recordOn(day);
      const book = !trendHistory?.until || day < trendHistory.until ? bookOn?.(day) : undefined;
      const record = book && (!own || book.day >= own.day) ? book : own;
      if (!record) {
        return {
          day,
          amount: null,
          observed: false,
          status: "incomplete",
        };
      }
      const amount = record.currency === reportingCurrency
        ? record.amount
        : sourceByDay.get(record.day)?.total[reportingCurrency] ?? null;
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
      status: observation?.status ?? "incomplete",
    };
  });
  let missing = 0;
  let unavailable = 0;
  let abnormal = 0;
  for (const point of points) {
    if (!isManual && !point.observed) missing++;
    else if (point.amount === null) {
      if (sourceByDay.get(point.day)?.status) unavailable++;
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
