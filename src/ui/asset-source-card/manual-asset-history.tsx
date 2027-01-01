"use client";

import { isManualAssetSourcePaused } from "@/domain/asset-sources";
import { profitDirection, type ProfitColorScheme } from "@/ui/profit-color-scheme";
import { decimalSubtract } from "@/domain/decimal";
import { signedAmount } from "@/ui/signed-amount";
import type { ManualAssetRecord } from "@/server/ports";
import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import { AssetFinancialValue } from "@/ui/asset-financial-value";
import { VibeButton } from "@/ui/vibe/vibe-button";
import { useTablePagination, VibeTablePagination } from "@/ui/vibe/vibe-table-pagination";
import type { RecordInteraction } from "./source-trend";
import type { AssetSourceView } from "./types";

export function ManualAssetHistory({
  source,
  showSensitiveInfo,
  formatAmount,
  onEditRecord,
  onDeleteRecord,
  deleteDisabled,
  reviewDay,
  profitColorScheme,
  interaction,
  detailed = false,
}: {
  source: AssetSourceView;
  deleteDisabled?: boolean;
  reviewDay?: string;
  profitColorScheme?: ProfitColorScheme;
  interaction?: RecordInteraction;
  detailed?: boolean;
  showSensitiveInfo: boolean;
  formatAmount: (value: string) => string;
  onEditRecord: (record: ManualAssetRecord) => void;
  onDeleteRecord: (record: ManualAssetRecord) => void;
}) {
  const editable = !isManualAssetSourcePaused(source);
  const manualRecords = source.manualRecords ?? [];
  const focusDay = interaction?.selectedDay ?? reviewDay;
  const pagination = useTablePagination(manualRecords, source.id + focusDay, manualRecords.findIndex(row => row.day === focusDay));
  if (manualRecords.length === 0) return null;
  const name = assetSourceDisplayName(source);
  return (
    <>
      {!detailed ? <p className="asset-updated">
        最近记录日期：{manualRecords[0].day}
      </p> : null}
      <section className="manual-asset-history" aria-label={`${name}历史记录`}>
        <p className="card-label">{!detailed ? "历史记录" : "余额记录"}</p>
        {detailed && <div className="balance-columns">
          <span>日期</span><span>余额</span><span>较上次变化</span><span>{editable ? "操作" : ""}</span>
        </div>}
        <ol className="manual-asset-history-list" {...pagination.listProps}>
          {pagination.visibleItems.map(record => {
            const previous = manualRecords[manualRecords.indexOf(record) + 1];
            const change = detailed && showSensitiveInfo && previous?.currency === record.currency
              ? decimalSubtract(record.amount, previous.amount) : null;
            return (
              <li key={record.day} data-selected={record.day === (interaction?.hoverDay ?? interaction?.selectedDay) || undefined}
                onMouseEnter={() => interaction?.setHoverDay(record.day)} onMouseLeave={() => interaction?.setHoverDay()}>
                <span>{interaction ? <VibeButton type="button" variant="text" size="compact"
                  onClick={() => interaction.select(record.day)}>{record.day}</VibeButton> : record.day}{record.day === reviewDay && showSensitiveInfo && <small className="review-tag"> 待核对</small>}</span>
                <strong>
                  {showSensitiveInfo
                    ? <AssetFinancialValue unit={record.currency}>
                        {formatAmount(record.amount)}
                      </AssetFinancialValue>
                    : "••••••"}
                </strong>
                {detailed && <span className="balance-delta profit-color-value" data-profit-color-scheme={profitColorScheme}
                  data-profit-direction={change === null ? "neutral" : profitDirection(change)}>
                  {change !== null
                    ? <AssetFinancialValue>{signedAmount(change, formatAmount)}</AssetFinancialValue>
                    : "—"}
                </span>}
                {editable && <span className="manual-asset-history-actions">
                  <VibeButton
                    aria-label={`编辑 ${name} ${record.day} 数据`}
                    onClick={() => onEditRecord(record)}
                    type="button"
                    variant="text"
                  >
                    编辑
                  </VibeButton>
                  {showSensitiveInfo && <VibeButton
                    disabled={deleteDisabled}
                    tone="danger"
                    aria-label={`删除 ${name} ${record.day} 数据`}
                    onClick={() => onDeleteRecord(record)}
                    type="button"
                    variant="text"
                  >
                    删除
                  </VibeButton>}
                </span>}
              </li>
            );
          })}
        </ol>
        <VibeTablePagination label={`${name}历史记录分页`} pagination={pagination.controls} />
      </section>
    </>
  );
}
