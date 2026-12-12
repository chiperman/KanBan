"use client";

import type { ManualAssetRecord } from "@/server/ports";
import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import { AssetFinancialValue } from "@/ui/asset-financial-value";
import { VibeButton } from "@/ui/vibe/vibe-button";
import { useTablePagination, VibeTablePagination } from "@/ui/vibe/vibe-table-pagination";
import type { AssetSourceView } from "./types";

export function ManualAssetHistory({
  source,
  showSensitiveInfo,
  formatAmount,
  onEditRecord,
  onDeleteRecord,
}: {
  source: AssetSourceView;
  showSensitiveInfo: boolean;
  formatAmount: (value: string) => string;
  onEditRecord: (record: ManualAssetRecord) => void;
  onDeleteRecord: (record: ManualAssetRecord) => void;
}) {
  const manualRecords = source.manualRecords ?? [];
  const pagination = useTablePagination(manualRecords, source.id);
  if (manualRecords.length === 0) return null;
  const name = assetSourceDisplayName(source);
  return (
    <>
      <p className="asset-updated">
        最近记录日期：{manualRecords[0].day}
      </p>
      <section className="manual-asset-history" aria-label={`${name}历史记录`}>
        <p className="card-label">历史记录</p>
        <ol className="manual-asset-history-list" {...pagination.listProps}>
          {pagination.visibleItems.map((record) => (
            <li key={record.day}>
              <span>{record.day}</span>
              <strong>
                {showSensitiveInfo
                  ? <AssetFinancialValue unit={record.currency}>
                      {formatAmount(record.amount)}
                    </AssetFinancialValue>
                  : "••••••"}
              </strong>
              <span className="manual-asset-history-actions">
                <VibeButton
                  onClick={() => onEditRecord(record)}
                  type="button"
                  variant="text"
                >
                  编辑
                </VibeButton>
                <VibeButton
                  onClick={() => onDeleteRecord(record)}
                  type="button"
                  variant="text"
                >
                  删除
                </VibeButton>
              </span>
            </li>
          ))}
        </ol>
        <VibeTablePagination label={`${name}历史记录分页`} pagination={pagination.controls} />
      </section>
    </>
  );
}
