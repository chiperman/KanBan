import type { SourceTrendEntry } from "@/domain/daily-trend-observations";
import { createManualRecordLookup, type ManualAssetRecord } from "@/domain/manual-asset-records";
import type { ReportingCurrency } from "@/domain/valuation";
import type { AssetTrendChartPoint } from "@/ui/asset-trend-chart";
import type { AssetSourceView } from "./types";

type ManualTrendRecord = Pick<ManualAssetRecord, "day" | "amount" | "currency">;

function missingRateLabel(day: string) {
  return `缺少 ${day} 的汇率`;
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
  const missingRateDays = new Set<string>();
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
      if (amount === null) missingRateDays.add(record.day);
      return {
        day,
        amount,
        manualRecordDay: record.day,
        ...(amount === null && { unavailableLabel: missingRateLabel(record.day) }),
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
  if (isManual) {
    const notice = "手工记录";
    if (!missingRateDays.size) return { points, notice };
    const reason = missingRateDays.size === 1
      ? missingRateLabel([...missingRateDays][0]) : `${missingRateDays.size} 个记录日缺少汇率`;
    return points.some(point => point.amount !== null)
      ? { points, notice: `${notice}，${reason}` }
      : { points, notice, emptyMessage: `${reason}，无法折算为 ${reportingCurrency}` };
  }
  let missing = 0;
  let unavailable = 0;
  let abnormal = 0;
  for (const point of points) {
    if (!point.observed) missing++;
    else if (point.amount === null) unavailable++;
    else if (point.status !== "complete") abnormal++;
  }
  const limits = [
    abnormal && `${abnormal} 天不完整或过期`,
    unavailable && `${unavailable} 天未估值`,
  ].filter(Boolean).join("，");
  const notice = [
    missing && `缺少 ${missing} 天观测`,
    limits && `数据受限：${limits}`,
  ].filter(Boolean).join("，");
  return { points, notice };
}
