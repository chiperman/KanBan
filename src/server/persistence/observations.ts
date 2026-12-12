import type { AssetSourceSummary, ManualAssetRecord } from "@/server/ports";

export function applyLatestManualAssetRecord(
  source: AssetSourceSummary,
  record: ManualAssetRecord | null,
  changedAt: string,
): AssetSourceSummary {
  return {
    ...source,
    hasManualRecord: record !== null,
    snapshot: {
      ...source.snapshot,
      total: record === null
        ? { amount: "0", currency: "CNY" }
        : { amount: record.amount, currency: record.currency },
      syncedAt: record?.recordedAt ?? changedAt,
    },
    sync: {
      status: "current",
      lastSuccessfulAt: record?.recordedAt ?? changedAt,
      lastAttemptAt: changedAt,
      error: null,
      failedMode: null,
    },
  };
}
