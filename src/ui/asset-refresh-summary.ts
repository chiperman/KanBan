import type { WorkbenchSource } from "@/domain/asset-sources";
import { hasCurrentAssetBalance, shanghaiDay } from "@/domain/daily-asset-snapshots";
import type { RefreshableAssetSource } from "./asset-refresh-coordinator";
import { sourceSyncFailureReason } from "./asset-source-status";
import { formatShanghaiDateTime } from "./shanghai-date-time";

export interface OverviewRefreshDetails {
  awaitingUpdate: boolean;
  valuationIssues: ReadonlyMap<string, string | null>;
}

function assetTime(timestamp: number, currentDay: string) {
  const stamp = formatShanghaiDateTime(new Date(timestamp));
  const [day, time] = stamp.split(" ");
  if (day === currentDay) return time;
  if (Date.parse(currentDay) - Date.parse(day) === 86_400_000) return "昨天 " + time;
  return day.slice(0, 4) === currentDay.slice(0, 4) ? stamp.slice(5) : stamp;
}

/** 同步状态跟随当前范围及实际展示的快照。估值问题不算同步失败。 */
export function assetRefreshSummary(
  sources: WorkbenchSource[],
  currentDay: string,
  failedSources: RefreshableAssetSource[],
  valuationIssues?: OverviewRefreshDetails["valuationIssues"],
) {
  const failures = new Map(failedSources.map(source => [source.id, source]));
  const rows = sources.map(source => {
    const automatic = source.kind !== "manual" && source.lifecycle !== "disconnected";
    const valuationIssue = valuationIssues?.get(source.id);
    const failure = automatic ? failures.get(source.id) : undefined;
    const latest = failure ?? source;
    const stale = automatic && (!!failure || !hasCurrentAssetBalance(source, currentDay));
    // 单独同步到当天余额后，仍可能缺少用于计算变动的完整批次。
    const needsFullSync = stale && !failure && source.sync.status === "current" && !source.sync.error &&
      Number.isFinite(Date.parse(source.snapshot.syncedAt)) && shanghaiDay(source.snapshot.syncedAt) === currentDay;
    const success = automatic ? Date.parse(source.sync.lastSuccessfulAt) : NaN;
    const stamp = Number.isFinite(success) ? assetTime(success, currentDay) : null;
    const reason = latest.sync?.error != null ? sourceSyncFailureReason(latest) :
      failure && failure.sync?.status !== "expired" ? "刷新未完成" : null;
    return { source, automatic, valuationIssue, stale, needsFullSync, success, stamp,
      failure: stale && (reason || failure?.credentialAvailable === false) ? latest : null,
      reason: stale ? reason : null };
  });
  const automatic = rows.filter(row => row.automatic);
  const stale = automatic.filter(row => row.stale);
  const issues = rows.filter(row => row.stale || row.valuationIssue);
  const latest = automatic.reduce<(typeof rows)[number] | undefined>((last, row) =>
    row.success > (last?.success ?? -Infinity) ? row : last, undefined);
  const commonTime = issues.length > 1 && issues.every(row =>
    row.stale && !row.needsFullSync && row.stamp === issues[0].stamp)
    ? issues[0].stamp : null;
  return {
    stamp: latest?.stamp ?? null,
    hasAutomatic: automatic.length > 0,
    commonTime,
    issues,
    staleCount: stale.length,
    needsBatch: stale.some(row => !row.failure),
  };
}

export type AssetRefreshSummary = ReturnType<typeof assetRefreshSummary>;
