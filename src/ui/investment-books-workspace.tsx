"use client";

import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import {
  type automaticBookValues,
  bookVoidCheckKey,
  prepareInvestmentBook,
  INVESTMENT_BOOKS,
  type BookRecord,
  type InvestmentBookId,
  type BookViewState,
} from "@/domain/investment-books";
import type { BookMember } from "@/domain/source-investment-book";
import {
  DEFAULT_MARKET_BENCHMARK_SYMBOLS,
  type MarketBenchmarkSymbol,
} from "@/domain/market-benchmark";
import type {
  InvestmentCashflow,
  ManualAssetRecord,
} from "@/server/ports";
import { AssetFinancialValue } from "@/ui/asset-financial-value";
import { AssetGlobalRefreshControl } from "@/ui/asset-refresh-controls";
import { bookRequest, RecordSaveOutcomeUnknown } from "@/ui/financial-record-requests";
import { useAssetTrendRange } from "@/ui/asset-trend-panel";
import { LongbridgeRealtimeNotice } from "@/ui/longbridge-realtime-notice";
import { type LongbridgeRealtimeState, useLongbridgeRealtime } from "@/ui/use-longbridge-realtime";
import { VibeButton } from "@/ui/vibe/vibe-button";
import { useWorkbenchDisplayPreferences } from "@/ui/workbench-display-preferences";
import { WorkbenchPageHeader } from "@/ui/workbench-page-header";
import { WorkspaceViewNavigation } from "@/ui/workspace-view-navigation";
import { memo, useMemo, useState } from "react";

import { ActionDialog } from "./investment-books/action-dialog";
import { RecordDialog } from "./investment-books/record-dialog";
import { ImportDialog } from "./investment-books/import-dialog";
import { BookPerformanceView } from "./investment-books/performance-view";
import { BookRecordsView } from "./investment-books/records-view";
import { useBookRecords } from "./investment-books/use-book-records";
import { MemberDialog, ResolveDialog } from "./investment-books/scope-dialogs";
import { bookMoney, labels, legacyCashflowLabel, type InvestmentBookSource } from "./investment-books/shared";

export { bookMoney, type InvestmentBookSource } from "./investment-books/shared";

type WorkspaceProps = {
  state: BookViewState;
  bookId: InvestmentBookId;
  voidCheck?: { key: string; id: string };
  initialRecordDay?: string;
  checkSourceId?: string;
  view?: "performance" | "records";
  sources: InvestmentBookSource[];
  automaticValues: ReturnType<typeof automaticBookValues>;
  manualRecords: ManualAssetRecord[];
  unassignedCashflows: InvestmentCashflow[];
  linkedRecordIds: string[];
  currentDay: string;
};

export function InvestmentBooksWorkspace(props: WorkspaceProps) {
  const { state, bookId, sources, automaticValues, manualRecords, currentDay } = props;
  const { liveSources, state: realtimeState, retry } = useLongbridgeRealtime(sources);
  const prepared = useMemo(
    () => prepareInvestmentBook({ state, bookId, sources, automaticValues, manualRecords, currentDay }),
    [state, bookId, sources, automaticValues, manualRecords, currentDay],
  );
  const { amount, historyComparison } = useMemo(() => prepared.resolve(liveSources), [prepared, liveSources]);
  return (
    <BookWorkspace
      {...props}
      prepared={prepared}
      bookAmount={amount}
      historyComparison={props.view === "records" ? null : historyComparison}
      realtimeState={realtimeState}
      retry={retry}
    />
  );
}

const BookWorkspace = memo(function BookWorkspace({
  state,
  bookId,
  voidCheck,
  initialRecordDay,
  checkSourceId,
  view = "performance",
  sources,
  manualRecords,
  unassignedCashflows,
  linkedRecordIds,
  currentDay,
  prepared,
  bookAmount,
  historyComparison,
  realtimeState,
  retry,
}: WorkspaceProps & {
  prepared: ReturnType<typeof prepareInvestmentBook>;
  bookAmount: string | null;
  historyComparison: ReturnType<typeof prepared.resolve>["historyComparison"];
  realtimeState: LongbridgeRealtimeState;
  retry(): void;
}) {
  const [curve, setCurve] = useState<"return" | "total">("total");
  const [enabledSymbols, setEnabledSymbols] = useState<MarketBenchmarkSymbol[]>([
    ...DEFAULT_MARKET_BENCHMARK_SYMBOLS,
  ]);
  const trendRange = useAssetTrendRange(
    initialRecordDay
      ? { preset: "custom", customRange: { startDay: initialRecordDay, endDay: initialRecordDay } }
      : undefined,
  );
  const checkSource = checkSourceId
    ? sources.find((source) => source.id === checkSourceId && source.kind === "manual")
    : undefined;
  const [dialog, setDialog] = useState<"import" | { day?: string; record?: BookRecord } | null>(null);
  const [voiding, setVoiding] = useState<BookRecord | null>(null);
  const [voidCheckHref, setVoidCheckHref] = useState<string>();
  const [member, setMember] = useState<BookMember | null>(null);
  const [resolving, setResolving] = useState<InvestmentCashflow | null>(null);
  const { showSensitiveInfo } = useWorkbenchDisplayPreferences();
  const content = useMemo(
    () => view === "records"
      ? { view, analysis: prepared.project(bookAmount) }
      : { view, analysis: prepared.analyze(bookAmount) },
    [view, prepared, bookAmount],
  );
  const recordList = useBookRecords(content.view === "records" ? content.analysis : null, state, showSensitiveInfo, manualRecords, sources, voidCheck);
  const pendingMembers = content.analysis.members.filter((row) => !row.confirmed);
  const bookHref = (id: InvestmentBookId, section = view) =>
    `/performance?book=${id}&view=${section}&recordFilter=${recordList.recordFilter}`;
  return (
    <div className="investment-books">
      <WorkbenchPageHeader
        title="投资账本"
        actions={
          <>
            <AssetGlobalRefreshControl />
            <VibeButton type="button" variant="primary" onClick={() => setDialog({})}>
              记账
            </VibeButton>
          </>
        }
      />
      <div className="investment-books__navigation">
        <WorkspaceViewNavigation
          appearance="tabs"
          label="选择投资账本"
          current={bookHref(bookId)}
          items={INVESTMENT_BOOKS.map((book) => ({ href: bookHref(book.id), label: book.name }))}
        />
        <WorkspaceViewNavigation
          appearance="tabs"
          label="账本视角"
          current={bookHref(bookId)}
          items={[
            { href: bookHref(bookId, "performance"), label: "收益表现" },
            { href: bookHref(bookId, "records"), label: "记账记录" },
          ]}
        />
      </div>
      {pendingMembers.length > 0 || state.unassignedLegacyIds.length > 0 ? (
        <div className="investment-books__pending">
          {pendingMembers.length > 0 ? (
            <section className="investment-books__pending-card" aria-label="待确认来源范围">
              <h2>来源范围待确认</h2>
              <p className="trend-note">
                确认加入日期后才能汇总自动资产，避免将账户接入误算为收益。
              </p>
              <ul className="manual-asset-history-list">
                {pendingMembers.map((row) => (
                  <li key={row.sourceId}>
                    <span>
                      {sources.find((source) => source.id === row.sourceId)
                        ? assetSourceDisplayName(
                            sources.find((source) => source.id === row.sourceId)!,
                          )
                        : "已移除来源"}
                    </span>
                    <VibeButton
                      type="button"
                      variant="outline"
                      size="compact"
                      onClick={() => setMember(row)}
                    >
                      确认范围
                    </VibeButton>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {state.unassignedLegacyIds.length > 0 ? (
            <section className="investment-books__pending-card" aria-label="旧资金待核对">
              <h2>旧资金待核对</h2>
              <p className="trend-note">
                有 {state.unassignedLegacyIds.length} 笔旧资金需要确认归属，确认前暂停收益计算。
              </p>
              <ul className="manual-asset-history-list">
                {unassignedCashflows.map((flow) => {
                  const label = legacyCashflowLabel(flow);
                  return (
                    <li key={flow.id}>
                      <span>{label}</span>
                      <strong>
                        <AssetFinancialValue unit={flow.currency}>
                          {showSensitiveInfo ? bookMoney(flow.amount) : "••••••"}
                        </AssetFinancialValue>
                      </strong>
                      <VibeButton
                        aria-label={`核对归属，${label}，${flow.currency}`}
                        type="button"
                        size="compact"
                        variant="outline"
                        onClick={() => setResolving(flow)}
                      >
                        核对归属
                      </VibeButton>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
        </div>
      ) : null}
      <LongbridgeRealtimeNotice
        state={realtimeState}
        retry={retry}
        sourceId={
          sources.find(
            (source) => source.kind === "longbridge" && source.lifecycle !== "disconnected",
          )?.id
        }
      />
      {content.view === "performance" ? (
        <BookPerformanceView
          analysis={content.analysis}
          state={state}
          sources={sources}
          historyComparison={historyComparison}
          showSensitiveInfo={showSensitiveInfo}
          enabledSymbols={enabledSymbols}
          setEnabledSymbols={setEnabledSymbols}
          trendRange={trendRange}
          currentDay={currentDay}
          curve={curve}
          setCurve={setCurve}
        />
      ) : null}
      {content.view === "records" ? (
        <BookRecordsView
          analysis={content.analysis}
          showSensitiveInfo={showSensitiveInfo}
          checkSourceId={checkSourceId}
          initialRecordDay={initialRecordDay}
          checkSource={checkSource}
          manualRecords={manualRecords}
          list={recordList}
          onImport={() => setDialog("import")}
          onEdit={record => setDialog({ record })}
          onUpdateAsset={day => setDialog({ day })}
          setVoiding={setVoiding}
        />
      ) : null}
      {dialog && dialog !== "import" ? (
        <RecordDialog
          ledger={content.analysis}
          records={state.records}
          sources={sources}
          manualRecords={manualRecords}
          currentDay={currentDay}
          initialDay={dialog.day}
          record={dialog.record}
          onVoid={row => {
            setDialog(null);
            setVoiding(row);
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === "import" ? (
        <ImportDialog bookId={bookId} onClose={() => setDialog(null)} />
      ) : null}
      {member ? (
        <MemberDialog member={member} currentDay={currentDay} onClose={() => setMember(null)} />
      ) : null}
      {resolving ? (
        <ResolveDialog
          flow={resolving}
          linkedRecordIds={linkedRecordIds}
          bookId={bookId}
          state={state}
          onClose={() => setResolving(null)}
        />
      ) : null}
      {voiding ? (
        <ActionDialog
          checkBookId={bookId}
          title="作废这条记录？"
          checkHref={voidCheckHref}
          description={
            <>
              {voiding.day}，{labels[voiding.kind]}，
              <AssetFinancialValue unit={voiding.currency}>
                {showSensitiveInfo ? voiding.amount : "••••••"}
              </AssetFinancialValue>
              。作废后重算收益，原件保留。
            </>
          }
          button="确认作废"
          onClose={() => setVoiding(null)}
          submit={async signal => {
            try {
              await bookRequest({ action: "void", bookId, id: voiding.id, previous: voiding, confirmation: "VOID_RECORD" }, signal);
            } catch (error) {
              if (error instanceof RecordSaveOutcomeUnknown && !signal.aborted) {
                const key = await bookVoidCheckKey(voiding).catch(() => null);
                if (!signal.aborted) setVoidCheckHref(key
                  ? `/performance?book=${bookId}&view=records&recordFilter=all&voidCheck=${key}`
                  : undefined);
              }
              throw error;
            }
          }}
        >
          {voiding.kind === "opening" ? <p>作废期初本金后，需补齐起点才能重新计算收益。</p> : null}
        </ActionDialog>
      ) : null}
    </div>
  );
});
