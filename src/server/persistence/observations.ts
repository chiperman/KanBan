import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import type { AssetSourceSummary, ManualAssetRecord } from "@/server/ports";

export type ManualTrendChange = { day: string; record: ManualAssetRecord | null };

export function manualAssetUpdate(
  source: AssetSourceSummary,
  { day, record }: ManualTrendChange,
  latest: ManualAssetRecord | null,
  changedAt: string,
) {
  const today = shanghaiDay(changedAt);
  const recordedToday = record?.day === today;
  const changes: ManualTrendChange[] = [];
  if (day !== today) changes.push({ day, record });
  if (!recordedToday && (!latest || latest.day <= day)) changes.push({ day: today, record: latest });
  const updated: AssetSourceSummary = {
    ...source,
    hasManualRecord: latest !== null,
    snapshot: {
      ...source.snapshot,
      total: latest === null
        ? { amount: "0", currency: "CNY" }
        : { amount: latest.amount, currency: latest.currency },
      syncedAt: latest?.recordedAt ?? changedAt,
    },
    sync: {
      status: "current",
      lastSuccessfulAt: latest?.recordedAt ?? changedAt,
      lastAttemptAt: changedAt,
      error: null,
      failedMode: null,
    },
  };
  return { updated, recordedToday, changes };
}
