import type { WorkbenchSource } from "@/domain/asset-sources";
import { hasCurrentAssetBalance, shanghaiDay } from "@/domain/daily-asset-snapshots";
import type { ReportingCurrency } from "@/domain/valuation";
import type { RefreshableAssetSource } from "./asset-refresh-coordinator";
import { sourceSyncFailureReason } from "./asset-source-status";
import { formatShanghaiDateTime } from "./shanghai-date-time";
import { isLocalTzzbSource } from "./tzzb-sources";

export interface OverviewRefreshDetails {
  currency: ReportingCurrency;
  awaitingUpdate: boolean;
  balances: ReadonlyMap<string, { amount: string | null; valuationIssue: string | null }>;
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
  balances?: OverviewRefreshDetails["balances"],
) {
  const failures = new Map(failedSources.map(source => [source.id, source]));
  const rows = sources.map(source => {
    const automatic = source.kind !== "manual" && source.lifecycle !== "disconnected";
    const balance = balances?.get(source.id);
    const failure = automatic ? failures.get(source.id) : undefined;
    const latest = failure ?? source;
    const stale = automatic && (!!failure || !hasCurrentAssetBalance(source, currentDay));
    // 单独同步到当天余额后，仍可能缺少用于计算变动的完整批次。
    const needsFullSync = stale && !failure && source.sync.status === "current" && !source.sync.error &&
      Number.isFinite(Date.parse(source.snapshot.syncedAt)) && shanghaiDay(source.snapshot.syncedAt) === currentDay;
    const success = automatic ? Date.parse(source.sync.lastSuccessfulAt) : NaN;
    const stamp = Number.isFinite(success) ? assetTime(success, currentDay) : null;
    // The normal batch cannot update the local broker view. Direct the
    // owner to the connection instead of offering an ineffective batch retry.
    const tzzbReason = isLocalTzzbSource(source)
      ? source.sync.diagnostic?.code ? sourceSyncFailureReason(source)
        : source.sync.error ?? "同花顺尚未同步今天的券商数据"
      : null;
    const reason = stale && tzzbReason !== null ? tzzbReason :
      latest.sync?.error != null ? sourceSyncFailureReason(latest) :
      failure && failure.sync?.status !== "expired" ? "刷新未完成" : null;
    return { source, automatic, balance, stale, needsFullSync, success, stamp,
      failure: stale && (reason || failure?.credentialAvailable === false) ? latest : null,
      reason: stale ? reason : null };
  });
  const automatic = rows.filter(row => row.automatic);
  const stale = automatic.filter(row => row.stale);
  const issues = rows.filter(row => row.stale || row.balance?.valuationIssue);
  const latest = automatic.reduce<(typeof rows)[number] | undefined>((last, row) =>
    row.success > (last?.success ?? -Infinity) ? row : last, undefined);
  const commonTime = stale.length > 0 && stale.every(row => row.stamp === stale[0].stamp)
    ? stale[0].stamp : null;
  const individuallyUpdated = stale.filter(row => row.needsFullSync).length;
  return {
    stamp: latest?.stamp ?? null,
    commonTime,
    rows: issues.length ? issues : automatic,
    hasIssues: issues.length > 0,
    staleCount: stale.length,
    individuallyUpdated,
    needsBatch: stale.some(row => !row.failure),
  };
}

export type AssetRefreshSummary = ReturnType<typeof assetRefreshSummary>;
