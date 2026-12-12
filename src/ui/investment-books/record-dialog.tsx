import { useMemo, useState } from "react";
import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import type { BookRecord } from "@/domain/investment-books";
import { isBookMemberOnDay, sourceInvestmentBookId } from "@/domain/source-investment-book";
import type { ManualAssetRecord } from "@/domain/manual-asset-records";
import { bookRequest } from "@/ui/financial-record-requests";
import { VibeAmountField } from "@/ui/vibe/vibe-amount-field";
import { VibeButton } from "@/ui/vibe/vibe-button";
import { VibeDateField } from "@/ui/vibe/vibe-date-field";
import { VibeField, VibeSelectField } from "@/ui/vibe/vibe-field";
import { VibeNotice } from "@/ui/vibe/vibe-notice";
import { VibeRadio, VibeRadioGroup } from "@/ui/vibe/vibe-radio";

import { ActionDialog } from "./action-dialog";
import type { BookLedger } from "./model";
import { labels, type InvestmentBookSource } from "./shared";

type Selection = { kind: BookRecord["kind"]; day: string; sourceId: string };

export function RecordDialog({
  ledger: { book, members, opening }, currentDay, initialDay, sources, manualRecords, record, onClose,
}: {
  ledger: Pick<BookLedger, "book" | "members" | "opening">;
  currentDay: string;
  initialDay?: string;
  sources: InvestmentBookSource[];
  manualRecords: ManualAssetRecord[];
  record?: BookRecord;
  onClose(): void;
}) {
  const backfill = book.automatic && !record && initialDay !== undefined;
  const defaultKind = book.automatic && !backfill ? "deposit" : "valuation";
  const startDay = record?.day ?? initialDay ?? currentDay;
  const accounts = useMemo(() => {
    if (book.automatic || record) return [];
    const byId = new Map(members.map(member => [member.sourceId, member]));
    return sources.flatMap(source => {
      const member = byId.get(source.id);
      return member?.confirmed && source.kind === "manual" && sourceInvestmentBookId(source) === book.id
        ? [{ member, value: source.id, label: assetSourceDisplayName(source) }] : [];
    });
  }, [book, members, record, sources]);
  const accountsOn = (day: string) => accounts.filter(({ member }) => isBookMemberOnDay(member, day));

  function load(selection: Selection) {
    const { kind, day } = selection;
    const available = accountsOn(day);
    const sourceId = available.some(row => row.value === selection.sourceId)
      ? selection.sourceId : available[0]?.value ?? "";
    const saved = record ?? (!book.automatic && kind === "valuation"
      ? manualRecords.find(row => row.sourceId === sourceId && row.day === day) : undefined);
    const amount = saved?.amount ?? "";
    const note = saved?.note ?? "";
    return { id: crypto.randomUUID(), kind, day, sourceId, amount, note, originalAmount: amount, originalNote: note };
  }
  const [draft, setDraft] = useState(() => load({ kind: record?.kind ?? defaultKind, day: startDay, sourceId: "" }));
  const [pending, setPending] = useState<Selection | null>(null);
  const [dateCleared, setDateCleared] = useState(false);
  const { id, kind, day, sourceId, amount, note } = draft;
  const asset = !book.automatic && !record && kind === "valuation";
  const available = asset ? accountsOn(day) : [];
  const selected = available.some(row => row.value === sourceId);
  const action = record ? "更正记录" : backfill ? "补录资产" : kind === "opening" ? "设置期初本金" : "新增记录";
  const amountLabel = asset || backfill ? "资产总额" : kind === "deposit" || kind === "withdrawal" ? `${labels[kind]}金额` : labels[kind];
  const modified = amount !== draft.originalAmount || note !== draft.originalNote;
  const checkQuery = asset
    ? new URLSearchParams({ recordFilter: "valuations", recordDay: day, recordSource: sourceId })
    : new URLSearchParams({ recordFilter: kind === "valuation" ? "valuations" : "funds", recordId: id });

  function switchTo(next: Selection) {
    setDraft(load(next));
    setPending(null);
    setDateCleared(false);
  }
  function request(next: Partial<Selection>) {
    const selection = { kind, day, sourceId, ...next };
    if (selection.kind === kind && selection.day === day && selection.sourceId === sourceId) return;
    if (modified) setPending(selection);
    else switchTo(selection);
  }
  function changeDay(value: string) {
    setDateCleared(!value);
    if (!value) return;
    if (asset) request({ day: value });
    else setDraft({ ...draft, day: value });
  }

  return (
    <ActionDialog
      title={`${action}（${book.name}）`}
      description={record ? "更正后重算收益，原记录保留。" : undefined}
      initialFocus={record || backfill ? undefined : '[role="radio"][aria-checked="true"]'}
      checkBookId={book.id}
      checkHref={`/performance?book=${book.id}&view=records&${checkQuery}`}
      dirty={modified || (!asset && day !== startDay)}
      disabled={dateCleared || (asset && !selected)}
      onClose={onClose}
      confirmation={pending ? {
        title: "放弃当前修改？",
        description: "切换后，尚未保存的金额和备注将被清除。",
        onCancel: () => setPending(null),
        actions: <>
          <VibeButton type="button" variant="text" onClick={() => setPending(null)}>继续编辑</VibeButton>
          <VibeButton type="button" tone="danger" onClick={() => switchTo(pending)}>放弃并切换</VibeButton>
        </>,
      } : undefined}
      submit={(signal, valuationChoices) => {
        const fields = { day, amount, currency: book.currency, note };
        if (asset) return bookRequest({ action: "asset", bookId: book.id, sourceId, ...fields, valuationChoices }, signal);
        return bookRequest({
          action: "save", bookId: book.id,
          record: { id, kind, ...fields, ...(record && { replacesId: record.id }) },
        }, signal);
      }}
    >
      <VibeDateField fieldId="book-record-day" label="记录日期" max={currentDay}
        disabled={book.automatic && kind === "valuation"}
        value={dateCleared ? "" : day} onValueChange={changeDay} />
      {!record && !backfill && kind !== "opening" ? (
        <div className="vibe-field">
          <span className="vibe-field__label">操作</span>
          <VibeRadioGroup<Selection["kind"]> label="操作" className="investment-books__record-filters"
            value={kind} onValueChange={kind => request({ kind })}>
            {!book.automatic ? (
              <VibeRadio value="valuation" variant="outline" checkedVariant="primary">当天资产金额</VibeRadio>
            ) : null}
            <VibeRadio value="deposit" variant="outline" checkedVariant="primary">入金</VibeRadio>
            <VibeRadio value="withdrawal" variant="outline" checkedVariant="primary">出金</VibeRadio>
          </VibeRadioGroup>
        </div>
      ) : null}
      {asset && available.length > 1 ? (
        <VibeSelectField fieldId="book-record-source" label="资产账户" value={sourceId}
          onValueChange={sourceId => request({ sourceId })}
          options={available} />
      ) : null}
      {asset && !selected ? (
        <VibeNotice tone="info" role="status">所选日期没有可用的 A 股账户，请检查手工证券来源及其纳入日期。</VibeNotice>
      ) : <>
        <VibeAmountField key={asset ? sourceId + day : kind} fieldId="book-record-amount"
          label={`${amountLabel}（${book.currency}）`}
          kind={asset ? "balance" : kind} value={amount} onValueChange={amount => setDraft({ ...draft, amount })} />
        <VibeField fieldId="book-record-note" label="备注（选填）" maxLength={1000}
          value={note} onChange={event => setDraft({ ...draft, note: event.target.value })} />
        <p className="trend-note">
          {kind === "opening" ? "填写起点当天已投入的本金。从零开始填 0，之后的出入金逐笔记录。"
            : asset ? "填写持仓和现金合计。当天有出入金，请另记一笔。"
              : backfill ? "填写这本账当天的资产总额，包含已同步的账户。补录后重算收益。"
              : kind === "valuation" ? "更正当天资产总额，不改变本金。"
                : "出入金只改变净投入。买卖、分红和同一本账内的互转无需记录。"}
        </p>
      </>}
      {!opening && !record && !backfill ? (
        <VibeButton type="button" variant="text" onClick={() => request({ kind: kind === "opening" ? defaultKind : "opening" })}>
          {kind === "opening" ? "返回记账" : "设置期初本金"}
        </VibeButton>
      ) : null}
    </ActionDialog>
  );
}
