"use client";

import dynamic from "next/dynamic";
import { BookReporting, bookReporting, type BookRates } from "./investment-books/reporting";
import { longbridgeReferenceRates } from "@/domain/valuation";
import { useSearchParams } from "next/navigation";
import type { InvestmentIndex, Period } from "@/domain/investment-periods";
import { isInvestmentBookId } from "@/domain/source-investment-book";
import { clearIntervalFilter, managedRecordsHref, setEarningsParams } from "./investment-books/navigation";
import type { FlowKind } from "./investment-books/composition";
import { readRange } from "./portfolio-navigation";
import { VibeSegmentedControl } from "./vibe/vibe-segmented-control";

import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import {
  bookVoidCheckKey,
  INVESTMENT_BOOKS,
  type BookRecord,
  type InvestmentBookId,
  type BookViewState,
} from "@/domain/investment-books";
import type { BookMember } from "@/domain/source-investment-book";
import type {
  InvestmentCashflow,
  ManualAssetRecord,
} from "@/server/ports";
import { AssetFinancialValue } from "@/ui/asset-financial-value";
import { PortfolioToolbar } from "@/ui/assets-header";
import { VibeIcon } from "@/ui/vibe/vibe-icon";
import { bookRequest, RecordSaveOutcomeUnknown } from "@/ui/financial-record-requests";
import type { AssetTrendRangeSelection } from "@/ui/asset-trend-panel";
import { PortfolioRealtimeNotice } from "@/ui/longbridge-realtime-notice";
import { VibeDialog } from "@/ui/vibe/vibe-dialog";
import type { ProfitColorScheme } from "@/ui/profit-color-scheme";
import { VibeButton } from "@/ui/vibe/vibe-button";
import { useWorkbenchDisplayPreferences } from "@/ui/workbench-display-preferences";
import { lazy, Suspense, useMemo, useState } from "react";

import { EarningsCalendar } from "./investment-books/calendar";
import { BookPerformanceView } from "./investment-books/performance-view";
import { manualAccountsOn } from "./investment-books/model";
import type { PeriodActions } from "./investment-books/period-notice";
import { useBookRecords } from "./investment-books/use-book-records";
import { bookMoney, labels, legacyCashflowLabel, type InvestmentBookSource } from "./investment-books/shared";

export { bookMoney, type InvestmentBookSource } from "./investment-books/shared";

// 记录管理支持直达时服务端渲染。弹窗只在打开时挂载到浏览器。
const BookRecordsView = lazy(() => import("./investment-books/records-view").then(module => ({ default: module.BookRecordsView })));
const BookValuationChart = lazy(() => import("./investment-books/valuation-chart").then(module => ({ default: module.BookValuationChart })));
const ActionDialog = dynamic(() => import("./investment-books/action-dialog").then(module => module.ActionDialog), { ssr: false });
const RecordDialog = dynamic(() => import("./investment-books/record-dialog").then(module => module.RecordDialog), { ssr: false });
const ImportDialog = dynamic(() => import("./investment-books/import-dialog").then(module => module.ImportDialog), { ssr: false });
const MemberDialog = dynamic(() => import("./investment-books/scope-dialogs").then(module => module.MemberDialog), { ssr: false });
const ResolveDialog = dynamic(() => import("./investment-books/scope-dialogs").then(module => module.ResolveDialog), { ssr: false });

type WorkspaceProps = {
  currentSources: InvestmentBookSource[];
  ratesByDay: BookRates;
  state: BookViewState;
  profitColorScheme: ProfitColorScheme;
  voidCheck?: { key: string; id: string };
  initialRecordDay?: string;
  checkSourceId?: string;
  sources: InvestmentBookSource[];
  allIndexes: InvestmentIndex[];
  historicalIndexes: InvestmentIndex[];
  manualRecords: ManualAssetRecord[];
  unassignedCashflows: InvestmentCashflow[];
  linkedRecordIds: string[];
  currentDay: string;
};

type BookDialog = {
  kind: "import" | "record" | "settings";
  initialKind?: BookRecord["kind"];
  target?: InvestmentBookId;
  day?: string;
  entryDay?: string;
  record?: BookRecord;
};

export function InvestmentBooksWorkspace({
  currentSources, ratesByDay, state, allIndexes, historicalIndexes, profitColorScheme, voidCheck, initialRecordDay, checkSourceId: requestedSourceId,
  sources, manualRecords, unassignedCashflows, linkedRecordIds, currentDay,
}: WorkspaceProps) {
  const { currency, showSensitiveInfo } = useWorkbenchDisplayPreferences();
  const reporting = useMemo(() => bookReporting(currency, ratesByDay, currentDay, longbridgeReferenceRates(currentSources)),
    [currency, ratesByDay, currentDay, currentSources]);
  const params = useSearchParams();
  const requested = params.get("book");
  const bookId = isInvestmentBookId(requested) ? requested : undefined;
  const requestedView = params.get("view");
  const view = requestedView === "manage" || requestedView === "records" ? requestedView : "performance";
  const selectedDay = params.get("date");
  const firstYear = Math.min(...allIndexes.map(({ ledger }) => Number((ledger.firstTrendDay ?? currentDay).slice(0,4))));
  const years = Array.from({length:Number(currentDay.slice(0,4)) - firstYear + 1}, (_, i) => String(firstYear + i)).reverse();
  const year = years.find(value => value === params.get("year"));
  const initial = useMemo(() => year ? {
    preset: "custom" as const,
    customRange: { startDay: year + "-01-01", endDay: year === currentDay.slice(0, 4) ? currentDay : year + "-12-31" },
  } : readRange(params, currentDay), [year, currentDay, params]);
  const trendRange: AssetTrendRangeSelection = {
    ...initial, preset:initial?.preset ?? "1m", customRange:initial?.customRange ?? null,
    onChange(preset, custom) {
      setEarningsParams({year:undefined,range:preset,start:custom?.startDay,end:custom?.endDay,...clearIntervalFilter});
    },
  };
  const entry = params.get("entry");
  function record(target?: InvestmentBookId, initialKind?: BookDialog["initialKind"]): BookDialog {
    return {kind:"record",target:target ?? bookId ?? INVESTMENT_BOOKS[0].id, initialKind};
  }
  const [activeDialog, setActiveDialog] = useState<BookDialog | null>(null);
  const dialog: BookDialog | null = activeDialog ?? (entry === "balance" ? record(bookId ?? "a-shares","valuation")
    : entry === "settings" ? {kind:"settings", target:bookId} : entry === "record" ? record() : null);
  function setDialog(next: BookDialog | null) {
    if (entry) setEarningsParams({entry:undefined});
    setActiveDialog(next);
  }
  const target = dialog?.target;
  const indexes = useMemo(() => bookId ? allIndexes.filter(row => row.ledger.book.id === bookId) : allIndexes,
    [allIndexes, bookId]);
  const historical = useMemo(() => bookId ? historicalIndexes.filter(row => row.ledger.book.id === bookId) : historicalIndexes,
    [historicalIndexes, bookId]);
  const analysis = bookId ? indexes[0].ledger : undefined;
  const projections = useMemo(() => view === "manage" ? indexes.map(index => index.ledger) : null, [view,indexes]);
  const activeLedger = allIndexes.find(item => item.ledger.book.id === target)?.ledger;
  const checkSourceId = params.get("recordSource") === requestedSourceId && params.get("recordDay") === initialRecordDay
    ? requestedSourceId : undefined;
  const checkSource = checkSourceId
    ? sources.find((source) => source.id === checkSourceId && source.kind === "manual")
    : undefined;
  const [voiding, setVoiding] = useState<BookRecord | null>(null);
  const [voidCheckHref, setVoidCheckHref] = useState<string>();
  const [member, setMember] = useState<BookMember | null>(null);
  const [resolving, setResolving] = useState<InvestmentCashflow | null>(null);
  const recordList = useBookRecords(projections, state, showSensitiveInfo, manualRecords, sources, voidCheck);
  const pendingMembers = state.members.filter(row => !row.confirmed && (!bookId || row.bookId === bookId));
  const resetCheck = {recordId:undefined, recordSource:undefined, recordDay:undefined, voidCheck:undefined, entry:undefined};
  function chooseBook(book: InvestmentBookId | undefined) {
    setEarningsParams({book, ...resetCheck});
  }
  function switchView(next: "performance" | "records") {
    const returning = view === "manage" && next === "records";
    setEarningsParams({
      view: next, recordFilter: undefined, returnView: undefined, ...resetCheck,
      ...(!returning && { ...clearIntervalFilter, metric:undefined, pane:undefined }),
      ...(next === "records" && !returning && year && {calendar:"year",date:initial?.customRange?.endDay}),
    }, view !== "manage");
  }
  function manage() {
    setDialog(null);
    setEarningsParams({view:"manage",recordFilter:"all", returnView:view, ...resetCheck},true);
  }
  function funds(period: Period, kind:FlowKind, day?:string) {
    setEarningsParams({view:"records", metric:"flows", date:day ?? period.end,
      calendar:!day && period.calendar ? "year" : undefined, flowCalendar:!day && period.calendar ? "1" : undefined, pane:undefined,
      recordFilter:undefined, flowKind:kind, flowStart:day ? undefined : period.start, flowEnd:day ? undefined : period.end,
      includeStart:!day && period.includeStart ? "1" : undefined, ...resetCheck},true);
  }
  function opening(id:InvestmentBookId) {
    setDialog({...record(id,"opening"), record:allIndexes.find(row => row.ledger.book.id === id)?.ledger.opening});
  }
  function settings() {
    if (bookId && !analysis?.opening) opening(bookId);
    else setDialog({kind:"settings",target:bookId});
  }
  const periodActions: PeriodActions = {
    opening, manage, settings,
    valuation: (target, day) => setDialog({ kind: "record", target, day }),
    importHistory: target => setDialog({ kind: "import", target }),
    canRecord(target, day) {
      const { ledger } = allIndexes.find(row => row.ledger.book.id === target)!;
      return ledger.book.automatic || manualAccountsOn(ledger, sources, day).length > 0;
    },
  };
  return (
    <BookReporting.Provider value={reporting}>
    <div className="investment-books slim-section" data-testid="earnings-workspace">
      <PortfolioToolbar investment />
      <header className="slim-row earnings-header">
        <div className="slim-actions">
          <VibeSegmentedControl label="选择账本" value={bookId ?? "all"}
            options={[{value:"all" as const,label:"全部账本"}, ...INVESTMENT_BOOKS.map(book => ({value:book.id,label:book.name}))]}
            onValueChange={id => chooseBook(id === "all" ? undefined : id)} />
          <VibeButton type="button" variant="text" size="compact" aria-label="账本设置" title="账本设置" onClick={settings}>
            <VibeIcon name="settings" />{analysis && !analysis.opening && "设置期初本金"}
          </VibeButton>
        </div>
        <div className="slim-actions">
          <VibeSegmentedControl label="收益视图" value={view === "manage" ? null : view}
            options={[{value:"performance",label:"收益分析",icon:"performance"},{value:"records",label:"每日记录",icon:"calendar"}]}
            onValueChange={switchView} />
          <VibeButton type="button" variant="primary" onClick={() => setDialog(record())}>
            <VibeIcon name="plus" still />记账
          </VibeButton>
        </div>
      </header>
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
                      disabled={!showSensitiveInfo} onClick={() => setMember(row)}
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
                        disabled={!showSensitiveInfo} onClick={() => setResolving(flow)}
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
      <PortfolioRealtimeNotice />
      {view === "performance" && <BookPerformanceView years={years} year={year}
        onYear={year => setEarningsParams({year, range:undefined, start:undefined, end:undefined, ...clearIntervalFilter})}
        indexes={indexes} historical={historical} scheme={profitColorScheme} history={state.records}
        sources={sources} visible={showSensitiveInfo} currentDay={currentDay} trendRange={trendRange}
        onFunds={funds} onBook={chooseBook} actions={periodActions} />}
      {view === "records" && <EarningsCalendar indexes={indexes} sources={sources}
        scheme={profitColorScheme} visible={showSensitiveInfo} currentDay={currentDay} actions={periodActions}
        onEdit={row => setDialog({...record(row.bookId),record:row})} />}
      <Suspense fallback={<p role="status" className="slim-empty">正在读取记录…</p>}>
        {view === "manage" ? <section className="slim-section slim-enter">
          <div className="slim-row">
            <VibeButton type="button" variant="text" onClick={() => switchView(params.get("returnView") === "performance" ? "performance" : "records")}>
              <VibeIcon name="arrow-left" />{params.get("returnView") === "performance" ? "收益分析" : "每日记录"}
            </VibeButton>
            <VibeSegmentedControl label="记录类型" value={recordList.recordFilter} options={[
              {value:"all",label:"全部记录"},{value:"funds",label:"资金流水"},{value:"valuations",label:"历史估值"}]}
              onValueChange={next => setEarningsParams({view:"manage",recordFilter:next,...resetCheck})} />
          </div>
          {analysis && recordList.recordFilter === "valuations" && (
            <BookValuationChart analysis={analysis} history={state.records} visible={showSensitiveInfo}
              currentDay={currentDay} initialRange={trendRange} />
          )}
          <BookRecordsView
            sources={sources}
            combined={!bookId}
            showSensitiveInfo={showSensitiveInfo}
            checkSourceId={checkSourceId}
            initialRecordDay={initialRecordDay}
            checkSource={checkSource}
            manualRecords={manualRecords}
            list={recordList}
            onImport={() => periodActions.importHistory(bookId)}
            onEdit={record => setDialog({ kind: "record", target: record.bookId, record })}
            onUpdateAsset={periodActions.valuation}
            setVoiding={setVoiding}
          />
        </section> : null}
      </Suspense>
      {dialog?.kind === "settings" && <VibeDialog title="账本设置" titleId="book-settings-title"
        onClose={() => setDialog(null)} actions={<VibeButton type="button" variant="outline" onClick={manage}>管理记录</VibeButton>}>
        <div className="slim-section">
          {indexes.map(({ledger}) => <section className="slim-row" key={ledger.book.id}>
            <strong>{ledger.book.name}</strong>
            <VibeButton type="button" variant="text" onClick={() => opening(ledger.book.id)}>
              {ledger.opening ? <>期初本金 <AssetFinancialValue unit={ledger.book.currency}>{showSensitiveInfo ? bookMoney(ledger.opening.amount) : "••••••"}</AssetFinancialValue></> : "设置期初本金"}
              <VibeIcon name="arrow-right" /></VibeButton>
          </section>)}
          <VibeButton type="button" variant="outline" disabled={!showSensitiveInfo} title={showSensitiveInfo ? undefined : "批量导入需先显示金额"} onClick={() => setDialog({kind:"import",target:bookId})}>导入历史</VibeButton>
        </div>
      </VibeDialog>}
      {showSensitiveInfo && dialog?.kind === "import" && !target && <VibeDialog title="选择导入账本" titleId="choose-investment-book" actions={null}
        onClose={() => setDialog(null)}>
        <div className="investment-books__choices">{INVESTMENT_BOOKS.map(book => (
          <VibeButton key={book.id} type="button" variant="outline"
            onClick={() => setDialog({ ...dialog, target: book.id })}>{book.name}</VibeButton>
        ))}</div>
      </VibeDialog>}
      {dialog?.kind === "record" && activeLedger ? (
        <RecordDialog
          key={activeLedger.book.id}
          ledger={activeLedger}
          initialKind={dialog.initialKind ?? (dialog.day ? "valuation" : undefined)}
          onBookChange={(id,day,kind) => setDialog({kind:"record",target:id,entryDay:day,initialKind:kind})}
          records={state.records}
          scopeChanges={state.scopeChanges}
          sources={sources}
          manualRecords={manualRecords}
          currentDay={currentDay}
          initialDay={dialog.day}
          entryDay={dialog.entryDay ?? (view === "records" && selectedDay && /^\d{4}-\d{2}-\d{2}$/.test(selectedDay) && selectedDay <= currentDay ? selectedDay : undefined)}
          record={dialog.record}
          onVoid={showSensitiveInfo ? row => {
            setDialog(null);
            setVoiding(row);
          } : undefined}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {showSensitiveInfo && dialog?.kind === "import" && target ? (
        <ImportDialog bookId={target} onClose={() => setDialog(null)} />
      ) : null}
      {showSensitiveInfo && member ? (
        <MemberDialog member={member} currentDay={currentDay} onClose={() => setMember(null)} />
      ) : null}
      {showSensitiveInfo && resolving ? (
        <ResolveDialog
          flow={resolving}
          linkedRecordIds={linkedRecordIds}
          bookId={bookId ?? INVESTMENT_BOOKS[0].id}
          state={state}
          onClose={() => setResolving(null)}
        />
      ) : null}
      {showSensitiveInfo && voiding ? (
        <ActionDialog
          checkBookId={voiding.bookId}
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
              await bookRequest({ action: "void", bookId: voiding.bookId, id: voiding.id, previous: voiding, confirmation: "VOID_RECORD" }, signal);
            } catch (error) {
              if (error instanceof RecordSaveOutcomeUnknown && !signal.aborted) {
                const key = await bookVoidCheckKey(voiding).catch(() => null);
                if (!signal.aborted) setVoidCheckHref(key
                  ? managedRecordsHref(voiding.kind === "valuation" ? "valuations" : "funds", voiding.bookId, { voidCheck: key })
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
    </BookReporting.Provider>
  );
}
