import { useMemo, useState } from "react";
import { isManualAssetSourcePaused } from "@/domain/asset-sources";
import { isBookMemberOnDay } from "@/domain/source-investment-book";
import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import { isSourceInvestmentRecordAmount } from "@/domain/source-investment-records";
import { matchesJoin, type ScopeChange } from "@/domain/valuation-scope";
import { decimalCompare } from "@/domain/decimal";
import { INVESTMENT_BOOKS, type InvestmentBookId, bookFundingDateIssue, bookValuationMoveIssue, changesBookRecord, keepsAutomaticValuation, type BookRecord } from "@/domain/investment-books";
import type { ManualAssetRecord } from "@/domain/manual-asset-records";
import { useRecordVisibility } from "@/ui/financial-record-dialog";
import { bookRequest } from "@/ui/financial-record-requests";
import { VibeAmountField } from "@/ui/vibe/vibe-amount-field";
import { VibeButton, VibeLink } from "@/ui/vibe/vibe-button";
import { VibeDateField } from "@/ui/vibe/vibe-date-field";
import { VibeField, VibeSelectField } from "@/ui/vibe/vibe-field";
import { VibeNotice } from "@/ui/vibe/vibe-notice";
import { VibeSegmentedControl } from "@/ui/vibe/vibe-segmented-control";

import { ActionDialog } from "./action-dialog";
import { managedRecordsHref } from "./navigation";
import { ValuationChoice } from "./valuation-choice";
import { manualAccountsOn, type BookLedger } from "./model";
import { labels, type InvestmentBookSource } from "./shared";

type Selection = { bookId?: InvestmentBookId; kind: BookRecord["kind"]; day: string; sourceId: string };

export function RecordDialog({
  ledger: { book, members, valuations, opening }, scopeChanges = [], currentDay, initialDay, entryDay, onBookChange, initialKind, initialSourceId, sources, manualRecords, records, record, onClose, onVoid,
}: {
  ledger: Pick<BookLedger, "book" | "members" | "opening" | "valuations">;
  currentDay: string;
  initialDay?: string;
  initialSourceId?: string;
  initialKind?: BookRecord["kind"];
  entryDay?: string;
  onBookChange?(id:InvestmentBookId, day:string, kind:BookRecord["kind"]):void;
  sources: InvestmentBookSource[];
  manualRecords: ManualAssetRecord[];
  records: BookRecord[];
  scopeChanges?: readonly ScopeChange[];
  record?: BookRecord;
  onClose(): void;
  onVoid?(record: BookRecord): void;
}) {
  const fixedDay = book.automatic && initialDay !== undefined;
  const byDay = useMemo(() => book.automatic ? new Map(valuations.map(row => [row.day, row])) : null, [book, valuations]);
  const startDay = record?.day ?? initialDay ?? entryDay ?? currentDay;
  const accountsOn = (day: string) => book.automatic || record ? [] : manualAccountsOn({ book, members }, sources, day);

  function load(selection: Selection) {
    const { kind, day } = selection;
    const available = accountsOn(day);
    const sourceId = available.some(row => row.value === selection.sourceId)
      ? selection.sourceId : available[0]?.value ?? "";
    const valuation = kind === "valuation" ? byDay?.get(day) : undefined;
    const manual = valuation?.record?.origin === "provider" ? undefined : valuation?.record;
    const previous = !book.automatic && !record && kind === "valuation"
      ? manualRecords.find(row => row.sourceId === sourceId && row.day === day) : undefined;
    const saved = record ?? manual ?? previous;
    const previousCurrency = saved && saved.currency !== book.currency ? saved.currency : null;
    const amount = saved && !previousCurrency ? saved.amount : "";
    const note = saved?.note ?? "";
    const source: NonNullable<BookRecord["valuationSource"]> =
      manual?.valuationSource ?? (valuation?.automatic && !manual ? "automatic" : "manual");
    return {
      id: crypto.randomUUID(), kind, day, sourceId, manual, amount, note, source, joinSourceId: record?.joinNeedsReview ? undefined : record?.joinSourceId,
      original: { amount, note, previous, previousCurrency, source, record: valuation?.record },
    };
  }
  const entryKind = book.automatic && !fixedDay && (!initialKind || initialKind === "valuation")
    ? "deposit" : initialKind ?? "valuation";
  const [draft, setDraft] = useState(() => load({
    kind: record?.kind ?? entryKind, day: startDay, sourceId: initialSourceId ?? "",
  }));
  const [zeroOpening, setZeroOpening] = useState(() => record?.kind === "opening" && decimalCompare(record.amount, "0") === 0);
  const [pending, setPending] = useState<Selection | null>(null);
  const [dateCleared, setDateCleared] = useState(false);
  const { id, kind, day, sourceId, note, manual, original } = draft;
  const amount = kind === "opening" && zeroOpening ? "0" : draft.amount;
  const inputDay = dateCleared ? "" : day;
  const joins = kind === "deposit" && inputDay && isSourceInvestmentRecordAmount(amount, kind) &&
    (inputDay !== opening?.day || record?.joinSourceId != null) ? scopeChanges.flatMap(row => {
      if (!matchesJoin(row, book.id, inputDay, amount, members) ||
          !members.some(member => member.sourceId === row.sourceId && member.confirmed &&
            member.fromDay === inputDay && member.toDay !== inputDay) ||
          records.some(other => !other.voidedAt && other.id !== record?.id && other.bookId === book.id &&
            other.day === inputDay && other.joinSourceId === row.sourceId)) return [];
      const source = sources.find(item => item.id === row.sourceId);
      return source ? [{ value: "join:" + source.id, label: "已计入" + assetSourceDisplayName(source) + "的纳入市值" }] : [];
    }) : [];
  const reviewJoin = joins.length > 0 || record?.joinSourceId != null;
  const joinSourceId = draft.joinSourceId && !joins.some(item => item.value === "join:" + draft.joinSourceId)
    ? undefined : draft.joinSourceId;
  const dateIssue = useMemo(() => {
    if (!inputDay) return null;
    if (kind === "valuation") return record ? bookValuationMoveIssue(records, record, inputDay) : null;
    return bookFundingDateIssue(records, book.id, { kind, day: inputDay, replacesId: record?.id });
  }, [book.id, inputDay, kind, record, records]);
  const bookAmount = book.automatic && kind === "valuation";
  const valuation = bookAmount ? byDay?.get(day) : undefined;
  const automatic = valuation?.automatic;
  const missingAutomatic = bookAmount && !automatic && draft.source === "automatic" && !!amount;
  const needsChoice = missingAutomatic && !keepsAutomaticValuation(manual, day, amount);
  const replacing = record ?? manual;
  const amountRecord = useMemo(() => {
    if (!manual?.replacesId) return manual;
    const history = new Map(records.map(row => [row.id, row]));
    let last = manual;
    while (last.replacesId) {
      const previous = history.get(last.replacesId);
      if (!previous || (previous.origin !== "manual" && previous.origin !== "import") ||
          previous.day !== day || decimalCompare(previous.amount, last.amount)) break;
      last = previous;
    }
    return last;
  }, [manual, records, day]);
  const asset = !book.automatic && !record && kind === "valuation";
  const available = asset ? accountsOn(day) : [];
  const selected = available.some(row => row.value === sourceId);
  const pausedAccount = asset && !selected && sources.find(source => isManualAssetSourcePaused(source) &&
    (!available.length || source.id === sourceId) && members.some(member =>
      member.sourceId === source.id && member.confirmed && isBookMemberOnDay(member, day)));
  const showAccounts = available.length > 1 || (available.length === 1 && !selected);
  const targetUnavailable = pending && pending.sourceId !== sourceId &&
    !available.some(row => row.value === pending.sourceId);
  const action = record ? "更正记录" : fixedDay ? (valuation?.amount == null ? "补录资产金额" : "修改资产金额")
    : kind === "opening" ? "设置期初本金" : "记账";
  const amountLabel = asset || bookAmount ? "当日余额" : kind === "deposit" || kind === "withdrawal" ? `${labels[kind]}金额` : labels[kind];
  const modified = replacing
    ? changesBookRecord(replacing, { day, amount, currency: book.currency, note, valuationSource: draft.source, joinSourceId })
    : amount !== original.amount || note !== original.note || draft.source !== original.source;
  const { hidden, reveal } = useRecordVisibility(id);
  const duplicate = !record && (kind === "deposit" || kind === "withdrawal") &&
    /^\d+(?:\.\d+)?$/.test(amount) && records.some(row =>
      !row.voidedAt && row.bookId === book.id && row.kind === kind && row.day === day &&
      row.currency === book.currency && decimalCompare(row.amount, amount) === 0);
  const checkHref = asset
    ? managedRecordsHref("valuations", book.id, { recordDay: inputDay, recordSource: sourceId })
    : managedRecordsHref(kind === "valuation" ? "valuations" : "funds", book.id, { recordId: id });

  function switchTo(next: Selection) {
    if (next.bookId && next.bookId !== book.id) {
      onBookChange?.(next.bookId,next.day,next.kind);
      return;
    }
    setDraft(load(next));
    setPending(null);
  }
  function request(next: Partial<Selection>) {
    const selection = { kind, day, sourceId, ...next };
    if (!selection.bookId && selection.kind === kind && selection.day === day && selection.sourceId === sourceId) return;
    if (modified) setPending(selection);
    else switchTo(selection);
  }
  function changeDay(value: string) {
    setDateCleared(!value);
    if (!value) return;
    if (asset || bookAmount) request({ day: value });
    else setDraft({ ...draft, day: value, joinSourceId: undefined });
  }

  return (
    <ActionDialog
      title={!record && !fixedDay && kind !== "opening" ? action : `${action}（${book.name}）`}
      description={record ? "更正后重算收益，原记录保留。" : undefined}
      initialFocus={record || fixedDay ? undefined : '[role="radio"][aria-checked="true"]'}
      recordVisible={!hidden}
      checkBookId={book.id}
      checkHref={checkHref}
      dirty={modified || dateCleared || (kind !== "valuation" && day !== startDay)}
      disabled={dateCleared || (reviewJoin && joinSourceId === undefined) || !!dateIssue || hidden || (asset && !selected) || (!!original.previousCurrency && !amount.trim()) ||
        ((!!record || bookAmount) && !modified) || (bookAmount && (!amount || needsChoice))}
      onClose={onClose}
      secondaryAction={fixedDay && onVoid && !hidden && original.record ? (
        <VibeButton className="book-valuation__void" type="button" variant="text" tone="danger"
          disabled={modified} onClick={() => onVoid(original.record!)}>
          {manual?.origin === "manual" ? "作废手动记录" : "作废原件"}
        </VibeButton>
      ) : null}
      confirmation={pending ? {
        title: targetUnavailable ? "无法切换账户" : "放弃当前修改？",
        description: targetUnavailable ? "要切换的账户已不在当天账本范围内，当前输入已保留。" : "切换后将丢弃未保存的修改。",
        onCancel: () => setPending(null),
        actions: <>
          <VibeButton type="button" variant="text" onClick={() => setPending(null)}>继续编辑</VibeButton>
          {!targetUnavailable ? (
            <VibeButton type="button" tone="danger" onClick={() => switchTo(pending)}>放弃并切换</VibeButton>
          ) : null}
        </>,
      } : undefined}
      submit={(signal, valuationChoices) => {
        const fields = { day: inputDay, amount, currency: book.currency, note };
        if (asset) return bookRequest({ action: "asset", bookId: book.id, sourceId, ...fields, previous: original.previous, valuationChoices }, signal);
        return bookRequest({
          action: "save", bookId: book.id, valuationChoices,
          record: {
            id, kind, ...fields, ...(replacing && { replacesId: replacing.id, previous: replacing }),
            ...(bookAmount && { valuationSource: draft.source }),
            ...(joinSourceId !== undefined && { joinSourceId }),
          },
        }, signal);
      }}
    >
      <div className="record-entry-head">
        {!record && !fixedDay && kind !== "opening" && onBookChange && <VibeSelectField fieldId="book-record-book"
          label="账本" value={book.id} options={INVESTMENT_BOOKS.map(row => ({value:row.id,label:row.name}))}
          onValueChange={bookId => request({bookId})} />}
        <VibeDateField fieldId="book-record-day" label={kind === "opening" ? "起始日期" : "记录日期"} max={currentDay}
          disabled={fixedDay} value={inputDay} onValueChange={changeDay} />
      </div>
      {dateIssue ? <VibeNotice tone="warning" role="status">{dateIssue}</VibeNotice> : null}
      {!record && !fixedDay && kind !== "opening" ? (
        <div className="vibe-field">
          <VibeSegmentedControl<Selection["kind"]>
            label="操作"
            value={kind}
            onValueChange={kind => request({ kind })}
            options={[
              ...(!book.automatic ? [{ value: "valuation" as const, label: "当日余额" }] : []),
              { value: "deposit", label: "入金" },
              { value: "withdrawal", label: "出金" },
            ]}
          />
        </div>
      ) : null}
      {showAccounts && !dateCleared ? (
        <VibeSelectField fieldId="book-record-source" label="资产账户" value={sourceId}
          onValueChange={sourceId => request({ sourceId })}
          options={available} />
      ) : null}
      {dateCleared && (asset || bookAmount) ? (
        <VibeNotice tone="info" role="status">请选择记录日期，查看当天的资产金额。</VibeNotice>
      ) : asset && !selected ? (
        <VibeNotice tone="info" role="status">
          {pausedAccount ? <>
            手工账户已停用，请恢复后再记账。
            <VibeLink variant="text" href={`/asset-sources/${encodeURIComponent(pausedAccount.id)}?view=manage`}>账户设置</VibeLink>
          </> : available.length ? "账户范围已变化，请重新选择资产账户。"
            : "所选日期没有可用的 A 股账户，请检查手工账户的投资分类及纳入日期。"}
        </VibeNotice>
      ) : hidden ? reveal : <>
        {kind === "opening" && <VibeSegmentedControl label="期初本金" value={zeroOpening ? "zero" : "known"}
          options={[{ value: "known", label: "已知本金" }, { value: "zero", label: "从零开始" }]}
          onValueChange={basis => setZeroOpening(basis === "zero")} />}
        {automatic ? (
          <ValuationChoice key={day} automatic={automatic} manual={amountRecord} currency={book.currency}
            amount={amount} source={draft.source}
            onChange={(source, amount) => setDraft({ ...draft, source, amount })} />
        ) : (
          <VibeAmountField key={kind === "valuation" ? sourceId + day : kind} fieldId="book-record-amount"
            label={`${amountLabel}（${book.currency}）`}
            disabled={kind === "opening" && zeroOpening} kind={asset ? "balance" : kind} value={amount} onValueChange={amount => setDraft({ ...draft, amount, source: "manual", joinSourceId: undefined })} />
        )}
        {needsChoice ? (
          <VibeNotice tone="warning" role="status" actions={
            <VibeButton type="button" variant="outline" onClick={() => setDraft({ ...draft, source: "manual" })}>改用手动金额</VibeButton>
          }>
            当天的自动金额已不可用，请改用手动金额或等待同步恢复。
          </VibeNotice>
        ) : missingAutomatic ? (
          <p className="trend-note">当前采用手动金额，自动同步恢复后将采用自动金额。</p>
        ) : null}
        {reviewJoin && <VibeSelectField fieldId="book-record-join" label="这笔入金是否已计入来源纳入市值？"
          value={joinSourceId === undefined ? null : joinSourceId === null ? "independent" : "join:" + joinSourceId}
          options={[...joins, { value: "independent", label: "独立入金，未计入纳入市值" }]}
          onValueChange={value => setDraft({ ...draft, joinSourceId: value === "independent" ? null : value.slice(5) })} />}
        {duplicate && <p role="status" className="trend-note">当天已有同额{labels[kind]}，请确认这是另一笔。</p>}
        <VibeField fieldId="book-record-note" label="备注（选填）" maxLength={1000}
          value={note} onChange={event => setDraft({ ...draft, note: event.target.value })} />
        {!bookAmount ? <p className="trend-note">
          {kind === "opening" ? zeroOpening ? "从第一笔入金前开始记录，首笔入金只需记一次。" : "填写起始日前的净投入，不含投资盈亏。"
            : original.previousCurrency ? `原记录使用 ${original.previousCurrency}。请填写 ${book.currency} 金额，保存后将替换当天的来源余额。`
            : asset ? "填写持仓和现金合计。当天有出入金，请另记一笔。"
              : kind === "valuation" ? "更正当天资产总额，不改变本金。"
                : "出入金只改变净投入。买卖、分红和同一本账内的互转无需记录。"}
        </p> : null}
      </>}
    </ActionDialog>
  );
}
