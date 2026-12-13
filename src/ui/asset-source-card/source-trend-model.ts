import type { SourceTrendEntry } from "@/domain/daily-trend-observations";
import { createManualRecordLookup, type ManualAssetRecord } from "@/domain/manual-asset-records";
import type { ReportingCurrency } from "@/domain/valuation";
import type { AssetTrendChartPoint } from "@/ui/asset-trend-chart";
import type { AssetSourceView } from "./types";

type ManualTrendRecord = Pick<ManualAssetRecord, "day" | "amount" | "currency">;

function missingRateLabel(day: string) {
  return `缺少 ${day} 的汇率`;
}

export function indexSourceTrend(
  history: readonly SourceTrendEntry[],
  manualRecords: readonly ManualTrendRecord[] | null,
  trendHistory?: AssetSourceView["trendHistory"],
) {
  let byDay: Map<string, SourceTrendEntry> | undefined;
  function sourceOn(day: string) {
    if (!byDay) {
      byDay = new Map();
      for (const row of history) byDay.set(row.day, row);
    }
    return byDay.get(day);
  }
  const recordOn = manualRecords && createManualRecordLookup(manualRecords);
  const bookOn = trendHistory && createManualRecordLookup(trendHistory.records);
  return { sourceOn, recordOn, bookOn, until: trendHistory?.until };
}

export function assetSourceTrendModel(
  { sourceOn, recordOn, bookOn, until }: ReturnType<typeof indexSourceTrend>,
  reportingCurrency: ReportingCurrency,
  trendDays: readonly string[],
) {
  const missingRateDays = new Set<string>();
  let missing = 0;
  let unavailable = 0;
  let abnormal = 0;
  const points = trendDays.map((day): AssetTrendChartPoint => {
    if (recordOn) {
      const own = recordOn(day);
      const book = !until || day < until ? bookOn?.(day) : undefined;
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
        : sourceOn(record.day)?.total[reportingCurrency] ?? null;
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
    const observation = sourceOn(day);
    const amount = observation?.total[reportingCurrency] ?? null;
    const status = observation?.status ?? "incomplete";
    if (!observation) missing++;
    else if (amount === null) unavailable++;
    else if (status !== "complete") abnormal++;
    return { day, amount, observed: !!observation, status };
  });
  if (recordOn) {
    const notice = "手工记录";
    if (!missingRateDays.size) return { points, notice };
    const reason = missingRateDays.size === 1
      ? missingRateLabel([...missingRateDays][0]) : `${missingRateDays.size} 个记录日缺少汇率`;
    return points.some(point => point.amount !== null)
      ? { points, notice: `${notice}，${reason}` }
      : { points, notice, emptyMessage: `${reason}，无法折算为 ${reportingCurrency}` };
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
