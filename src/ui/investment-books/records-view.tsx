import { useEffect, useMemo, useRef } from "react";
import { VibeDisclosure } from "@/ui/vibe/vibe-disclosure";
import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import { type BookRecord } from "@/domain/investment-books";
import type { ManualAssetRecord } from "@/server/ports";
import { AssetFinancialValue } from "@/ui/asset-financial-value";
import { InvestmentBookRecordAmount } from "@/ui/investment-book-record-amount";
import { ManualAssetRecordCheck } from "@/ui/manual-asset-record-dialog";
import { VibeButton } from "@/ui/vibe/vibe-button";
import { VibeRadio, VibeRadioGroup } from "@/ui/vibe/vibe-radio";
import { VibeNotice } from "@/ui/vibe/vibe-notice";
import { VibeSearchField } from "@/ui/vibe/vibe-field";
import { VibeTablePagination } from "@/ui/vibe/vibe-table-pagination";

import { buildBookDepositTotals, type BookLedger } from "./model";
import { bookMoney, type InvestmentBookSource } from "./shared";
import type { useBookRecords } from "./use-book-records";

function RecordNote({ record, note }: { record?: BookRecord; note: string }) {
  const imported = record?.origin === "import" && record.kind !== "opening" && record.note === note
    ? /^([^·\n]+) · ([^·\n]+) · 原始记录 ([^·\n]+)$/.exec(note)
    : null;
  if (!imported) return <p>{note}</p>;

  const [, provider, account, id] = imported;
  return (
    <dl>
      <div><dt>来源</dt><dd>{provider}</dd></div>
      <div><dt>账户</dt><dd>{account}</dd></div>
      <div><dt>原始记录</dt><dd>{id}</dd></div>
    </dl>
  );
}

export function BookRecordsView({
  analysis,
  showSensitiveInfo,
  checkSourceId,
  initialRecordDay,
  checkSource,
  manualRecords,
  list,
  unassignedLegacyCount,
  onImport,
  onEdit,
  setVoiding,
  onUpdateAsset,
}: {
  analysis: BookLedger;
  showSensitiveInfo: boolean;
  checkSourceId?: string;
  initialRecordDay?: string;
  checkSource?: InvestmentBookSource;
  manualRecords: ManualAssetRecord[];
  list: ReturnType<typeof useBookRecords>;
  unassignedLegacyCount: number;
  onImport(): void;
  onEdit(record: BookRecord): void;
  setVoiding(record: BookRecord): void;
  onUpdateAsset(day: string): void;
}) {
  const { recordFilter, setRecordFilter, text, setText, recordPagination, checkedRowKey, check } = list;
  const searching = text.trim() !== "";
  const depositTotals = useMemo(
    () => buildBookDepositTotals(analysis, unassignedLegacyCount),
    [analysis, unassignedLegacyCount],
  );
  const checkedRow = useRef<HTMLLIElement>(null);
  const focusedRowKey = useRef<string>(undefined);
  const currentPage = recordPagination.controls.currentPage;

  useEffect(() => {
    if (checkedRowKey === undefined) {
      if (!searching) focusedRowKey.current = undefined;
    } else if (checkedRow.current && focusedRowKey.current !== checkedRowKey) {
      focusedRowKey.current = checkedRowKey;
      checkedRow.current.focus();
    }
  }, [checkedRowKey, currentPage, searching]);

  return (
    <section className="source-performance" aria-label="统一记账记录">
      {check ? (
        <VibeNotice tone="info" role="status" actions={check.reveal && (
          <VibeButton type="button" variant="outline" onClick={check.reveal}>定位记录</VibeButton>
        )}>
          {check.message}
        </VibeNotice>
      ) : null}
      {checkSourceId && initialRecordDay ? (
        checkSource ? (
          <ManualAssetRecordCheck
            sourceId={checkSource.id}
            sourceName={assetSourceDisplayName(checkSource)}
            day={initialRecordDay}
            records={manualRecords}
          />
        ) : (
          <VibeNotice tone="warning">
            来源不可用，暂时无法核对资产记录。请先核对来源状态。
          </VibeNotice>
        )
      ) : null}
      <div className="investment-books__record-toolbar">
        <VibeRadioGroup className="investment-books__record-filters" label="记账记录类型" value={recordFilter} onValueChange={setRecordFilter}>
          {([
            ["all", "全部记录"],
            ["funds", "出入金"],
            ["valuations", "资产估值"],
          ] as const).map(([value, label]) => (
            <VibeRadio key={value} value={value} variant="text" className="vibe-button--range">{label}</VibeRadio>
          ))}
        </VibeRadioGroup>
        <VibeSearchField
          hideLabel
          fieldId="book-record-search"
          label="搜索记账记录"
          placeholder="搜索记录"
          value={text}
          onValueChange={setText}
        />
        <VibeButton type="button" variant="outline" onClick={onImport}>
          导入历史记账
        </VibeButton>
      </div>
      {recordPagination.controls.total === 0 ? (
        <div className="investment-books__empty">
          <p className="trend-note" role="status">
            {searching ? "没有匹配的记录。" : recordFilter === "funds" ? "暂无出入金记录。"
              : recordFilter === "valuations" ? "暂无资产估值记录。" : "暂无记账记录。"}
          </p>
        </div>
      ) : null}
      <ol className="investment-books__record-list" {...recordPagination.listProps}>
        {recordPagination.visibleItems.map((row) => (
          <li
            key={row.key}
            ref={row.key === checkedRowKey ? checkedRow : undefined}
            tabIndex={row.key === checkedRowKey ? -1 : undefined}
            aria-current={row.key === checkedRowKey ? "true" : undefined}
          >
            <div className="investment-books__record-identity">
              <time dateTime={row.day}>{row.day}</time>
              <span>{row.label}</span>
              <small>{row.basis}</small>
            </div>
            <strong className="investment-books__record-amount">
              <InvestmentBookRecordAmount
                amount={row.amount}
                currency={row.record?.currency ?? analysis.book.currency}
                record={row.record}
                masked={!showSensitiveInfo}
              />
              {row.kind === "deposit" ? (
                <small className="investment-books__basis investment-books__record-total">
                  <span>累计净投入</span>
                  <span>
                    {depositTotals.get(row.key) == null ? (
                      "数据不足"
                    ) : (
                      <AssetFinancialValue unit={analysis.book.currency}>
                        {showSensitiveInfo ? bookMoney(depositTotals.get(row.key)!) : "••••••"}
                      </AssetFinancialValue>
                    )}
                  </span>
                </small>
              ) : null}
            </strong>
            {row.note ? (
              <VibeDisclosure className="daily-trend-details investment-books__record-note" summary="备注">
                {showSensitiveInfo ? <RecordNote record={row.record} note={row.note} /> : <p>••••••</p>}
              </VibeDisclosure>
            ) : null}
            <div className="investment-books__record-actions">
              {"assetAction" in row && row.assetAction ? (
                <VibeButton
                  type="button"
                  variant="text"
                  aria-label={`${row.assetAction === "更新资产" ? "更新" : row.assetAction} ${row.day} 资产金额`}
                  onClick={() => onUpdateAsset(row.day)}
                >
                  {row.assetAction}
                </VibeButton>
              ) : row.record ? (
                <>
                  {row.record.currency === analysis.book.currency ? (
                    <VibeButton
                      type="button"
                      variant="text"
                      onClick={() => onEdit(row.record!)}
                      aria-label={`更正 ${row.day} ${row.label}`}
                    >
                      更正
                    </VibeButton>
                  ) : null}
                  <VibeButton
                    type="button"
                    variant="text"
                    tone="danger"
                    onClick={() => setVoiding(row.record!)}
                    aria-label={`作废 ${row.day} ${row.label}`}
                  >
                    作废
                  </VibeButton>
                </>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
      <VibeTablePagination label="记账记录分页" pagination={recordPagination.controls} />
    </section>
  );
}
