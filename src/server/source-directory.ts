import type { WorkbenchSource } from "@/domain/asset-sources";
import { hasDailyAmount, shanghaiDay } from "@/domain/daily-asset-snapshots";
import { daysForTrendRange } from "@/domain/daily-trend-observations";
import { priorBalances } from "@/domain/overview-history";
import type { BookMember } from "@/domain/source-investment-book";
import { projectTotalAssetTrendObservations, scopeAssetObservations } from "@/domain/total-asset-trend";
import type { AppServices } from "./app-services";

export async function readSourceDirectoryHistory(
  services: AppServices, sources: WorkbenchSource[], currentDay: string, members: BookMember[],
) {
  const [observations, imported, manualRecords] = await Promise.all([
    services.dailyAssetSnapshots.listTrendObservations(),
    services.dailyAssetSnapshots.listImportedSourceHistoryObservations(),
    services.manualAssetRecords.list(),
  ]);
  const scoped = scopeAssetObservations({ observations, sources, currentDay, members, manualRecords });
  const prior = priorBalances(projectTotalAssetTrendObservations(scoped, imported), currentDay);

  // 只数来源实际留下的每日快照，不拿补齐的余额或导入估值填满空白日期。
  const days = daysForTrendRange("30d", currentDay);
  const bySource = new Map<string, Set<string>>();
  function record(id: string, day: string) {
    if (day > currentDay) return;
    const recorded = bySource.get(id) ?? new Set<string>();
    if (day >= days[0]) recorded.add(day);
    bySource.set(id, recorded);
  }
  for (const { day, sources: entries } of observations) {
    for (const row of entries) {
      if (row.kind !== "manual" && row.status !== "expired" && hasDailyAmount(row.total) &&
          shanghaiDay(row.capturedAt) === day) record(row.sourceId, day);
    }
  }
  for (const row of manualRecords) record(row.sourceId, row.day);
  const coverage = Object.fromEntries(sources.map(({ id }) => {
    const recorded = bySource.get(id);
    return [id, recorded ? days.filter(day => recorded.has(day)) : null];
  }));
  return { prior, coverage };
}
