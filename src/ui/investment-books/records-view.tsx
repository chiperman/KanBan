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
import { VibeField } from "@/ui/vibe/vibe-field";
import { VibeTablePagination } from "@/ui/vibe/vibe-table-pagination";

import { buildBookDepositTotals, type BookLedger } from "./model";
import { bookMoney, type InvestmentBookSource } from "./shared";
import type { useBookRecords } from "./use-book-records";

export function BookRecordsView({
  analysis,
  showSensitiveInfo,
  checkSourceId,
  initialRecordDay,
  checkSource,
  manualRecords,
  list,
  unassignedLegacyCount,
  setDialog,
  setEditing,
  setVoiding,
  setAssetDay,
}: {
  analysis: BookLedger;
  showSensitiveInfo: boolean;
  checkSourceId?: string;
  initialRecordDay?: string;
  checkSource?: InvestmentBookSource;
  manualRecords: ManualAssetRecord[];
  list: ReturnType<typeof useBookRecords>;
  unassignedLegacyCount: number;
  setDialog(value: "import" | "asset"): void;
  setEditing(record: BookRecord): void;
  setVoiding(record: BookRecord): void;
  setAssetDay(day: string): void;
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
      <header className="investment-books__section-heading">
        <h2>记账记录</h2>
        <VibeButton type="button" variant="outline" onClick={() => setDialog("import")}>
          导入历史记账
        </VibeButton>
      </header>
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
            <VibeRadio key={value} value={value} variant="outline" checkedVariant="primary">{label}</VibeRadio>
          ))}
        </VibeRadioGroup>
        <VibeField
          density="compact"
          fieldId="book-record-search"
          label="搜索记账记录"
          type="search"
          autoComplete="off"
          placeholder={showSensitiveInfo ? "搜索日期、类型、来源或备注" : "搜索日期、类型或来源"}
          value={text}
          onChange={event => setText(event.target.value)}
        />
      </div>
      {recordPagination.controls.total === 0 ? (
        <div className="investment-books__empty">
          <p className="trend-note" role="status">
            {searching ? "没有匹配的记录。" : recordFilter === "funds" ? "暂无出入金记录。"
              : recordFilter === "valuations" ? "暂无资产估值记录。" : "暂无记账记录。"}
          </p>
        </div>
      ) : null}
      <ol className="manual-asset-history-list investment-books__record-list" {...recordPagination.listProps}>
        {recordPagination.visibleItems.map((row) => (
          <li
            key={row.key}
            ref={row.key === checkedRowKey ? checkedRow : undefined}
            tabIndex={row.key === checkedRowKey ? -1 : undefined}
            aria-current={row.key === checkedRowKey ? "true" : undefined}
          >
            <div className="investment-books__record-identity">
              <time dateTime={row.day}>{row.day}</time>
              <span>
                {row.label}
                <small className="investment-books__basis">{row.basis}</small>
              </span>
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
            <div className="source-performance__record-actions">
              {row.record ? (
                <>
                  {row.record.currency === analysis.book.currency ? (
                    <VibeButton
                      type="button"
                      variant="text"
                      onClick={() => setEditing(row.record!)}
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
              ) : row.basis === "手动资产金额" ? (
                <VibeButton
                  type="button"
                  variant="text"
                  onClick={() => {
                    setAssetDay(row.day);
                    setDialog("asset");
                  }}
                >
                  更新资产
                </VibeButton>
              ) : null}
            </div>
            {row.record?.note ? (
              <VibeDisclosure className="investment-books__record-note" summary="备注">
                <p>{showSensitiveInfo ? row.record.note : "••••••"}</p>
              </VibeDisclosure>
            ) : null}
          </li>
        ))}
      </ol>
      <VibeTablePagination label="记账记录分页" pagination={recordPagination.controls} />
    </section>
  );
}
