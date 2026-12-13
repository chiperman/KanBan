import {
  bookFundingDateIssue,
  investmentBook,
  INVESTMENT_BOOKS,
  legacyCashflowReview,
  legacyFundingKind,
  type InvestmentBookId,
  type BookViewState,
} from "@/domain/investment-books";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import type { BookMember } from "@/domain/source-investment-book";
import type { InvestmentCashflow } from "@/server/ports";
import { AssetFinancialValue } from "@/ui/asset-financial-value";
import { bookRequest } from "@/ui/financial-record-requests";
import { formatShanghaiDateTime } from "@/ui/shanghai-date-time";
import { VibeDateField } from "@/ui/vibe/vibe-date-field";
import { VibeButton } from "@/ui/vibe/vibe-button";
import { VibeSelectField } from "@/ui/vibe/vibe-field";
import { VibeNotice } from "@/ui/vibe/vibe-notice";
import { useWorkbenchDisplayPreferences } from "@/ui/workbench-display-preferences";
import { useState } from "react";

import { ActionDialog } from "./action-dialog";
import { fundingRecordBasis, labels, legacyCashflowLabel } from "./shared";

export function SourceBookRange({ member, currentDay }: { member: BookMember; currentDay: string }) {
  const [editing, setEditing] = useState<BookMember | null>(null);
  const { fromDay, toDay, confirmed } = member;
  const range = !confirmed ? "范围待确认"
    : fromDay && fromDay === toDay ? `${fromDay} 当天加入并退出，未计入`
    : [fromDay && `${fromDay} 起计入`, toDay && `${toDay} 退出`].filter(Boolean).join("，") || "全部历史";
  return (
    <div className="asset-source-detail__management-row" id="source-book-range">
      <div>
        <h3>{investmentBook(member.bookId).name}账本</h3>
        <p>{range}</p>
      </div>
      <VibeButton type="button" variant="outline" onClick={() => setEditing(member)}>
        {confirmed ? "调整范围" : "确认范围"}
      </VibeButton>
      {editing ? <MemberDialog member={editing} currentDay={currentDay} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

export function MemberDialog({
  member,
  currentDay,
  onClose,
}: {
  member: BookMember;
  currentDay: string;
  onClose(): void;
}) {
  const [fromDay, setFromDay] = useState(member.fromDay ?? "");
  const [toDay, setToDay] = useState(member.toDay ?? "");
  const dirty = fromDay !== (member.fromDay ?? "") || toDay !== (member.toDay ?? "");
  const openStart = member.confirmed && member.fromDay === null;
  const validRange = (openStart || fromDay !== "") && (toDay === "" || toDay >= fromDay);
  return (
    <ActionDialog
      checkBookId={member.bookId}
      checkHref={`/asset-sources/${encodeURIComponent(member.sourceId)}?view=manage#source-book-range`}
      title={member.confirmed ? "调整来源范围" : "确认来源范围"}
      description={member.confirmed ? "保存后将按新日期重新汇总历史资产，保留原始记录和整账金额。"
        : "请确认该账户从哪天起计入账本。接入账户不会记为入金。"}
      dirty={dirty}
      onClose={onClose}
      disabled={!validRange || (member.confirmed && !dirty)}
      submit={(signal) =>
        bookRequest({
          action: "member",
          bookId: member.bookId,
          sourceId: member.sourceId,
          previous: { fromDay: member.fromDay, toDay: member.toDay, confirmed: member.confirmed },
          fromDay: fromDay || null,
          toDay: toDay || null,
        }, signal)
      }
    >
      <VibeDateField
        fieldId="book-member-from"
        clearable={openStart}
        label={openStart ? "计入资产的起始日（留空则不限起点）" : "计入资产的起始日"}
        max={currentDay}
        value={fromDay}
        onValueChange={setFromDay}
      />
      <VibeDateField
        clearable
        fieldId="book-member-to"
        label="退出日（可空，当天起不再计入）"
        max={currentDay}
        value={toDay}
        onValueChange={setToDay}
      />
      {toDay !== "" && toDay < fromDay ? (
        <VibeNotice tone="error" role="alert">
          退出日不能早于起始日。
        </VibeNotice>
      ) : null}
      {!member.confirmed ? <p className="trend-note">确认前暂停汇总，导入的整账金额保持不变。</p> : null}
    </ActionDialog>
  );
}
export function ResolveDialog({
  flow,
  linkedRecordIds,
  bookId,
  state,
  onClose,
}: {
  flow: InvestmentCashflow;
  linkedRecordIds: string[];
  bookId: InvestmentBookId;
  state: BookViewState;
  onClose(): void;
}) {
  const { showSensitiveInfo } = useWorkbenchDisplayPreferences();
  const [target, setTarget] = useState(bookId);
  const [choice, setChoice] = useState<{ recordId: string; review: ReturnType<typeof legacyCashflowReview> } | null>(null);
  const books = INVESTMENT_BOOKS.filter(book => book.currency === flow.currency);
  const validTarget = books.some(book => book.id === target);
  const review = legacyCashflowReview(flow, state, target, new Set(linkedRecordIds));
  const matching = validTarget ? review.candidates : [];
  const independentIssue = validTarget ? bookFundingDateIssue(state.records, target, {
    kind: legacyFundingKind(flow.kind), day: shanghaiDay(flow.occurredAt),
  }) : null;
  const selectionExpired = choice !== null && (choice.review.candidates.length !== matching.length ||
    matching.some((row, index) => row.id !== choice.review.candidates[index].id));
  const recordId = selectionExpired || (independentIssue && !choice?.recordId)
    ? null : choice?.recordId ?? (matching.length ? null : "");
  return (
    <ActionDialog
      checkBookId={target}
      title="确认旧资金记录归属"
      description={
        <>
          {legacyCashflowLabel(flow)}，
          <AssetFinancialValue unit={flow.currency}>
            {showSensitiveInfo ? flow.amount : "••••••"}
          </AssetFinancialValue>
          {showSensitiveInfo ? `，${flow.note ?? "无备注"}` : null}
        </>
      }
      dirty={target !== bookId || choice !== null}
      disabled={!validTarget || recordId === null}
      onClose={onClose}
      submit={(signal) =>
        bookRequest({
          action: "resolve",
          bookId: target,
          cashflowId: flow.id,
          recordId: recordId === "" ? null : recordId ?? undefined,
          previous: choice?.review ?? review,
        }, signal)
      }
    >
      <VibeSelectField<InvestmentBookId>
        fieldId="book-resolve-target"
        label="归属账本"
        disabled={!books.length}
        value={target}
        onValueChange={(value) => {
          setTarget(value);
          setChoice(null);
        }}
        options={books.map((book) => ({ value: book.id, label: book.name }))}
      />
      <VibeSelectField
        fieldId="book-resolve-record"
        label="计账方式"
        disabled={!validTarget || (!!independentIssue && !matching.length)}
        value={recordId}
        onValueChange={recordId => setChoice({ recordId, review })}
        options={[
          { value: "", label: "作为一笔独立资金计入", disabled: !!independentIssue },
          ...matching.map((row, index) => {
            const amount = `${showSensitiveInfo ? row.amount : "••••••"} ${row.currency}`;
            if (matching.length === 1) {
              return { value: row.id, label: `关联已有 ${row.day} ${labels[row.kind]} ${amount}，只计一次` };
            }
            const detail = showSensitiveInfo && row.note ? row.note : `录于 ${formatShanghaiDateTime(row.recordedAt)}`;
            return {
              value: row.id,
              label: `关联${labels[row.kind]} ${index + 1}，${fundingRecordBasis(row, flow.currency)}，${amount}，${detail}`,
            };
          }),
        ]}
      />
      {!validTarget ? (
        <VibeNotice tone="info" role="status">
          {books.length ? `请选择以 ${flow.currency} 记账的账本。` : `没有以 ${flow.currency} 记账的账本，这笔旧资金仍待核对。`}
        </VibeNotice>
      ) : independentIssue && !recordId ? (
        <VibeNotice tone="info" role="status">
          {independentIssue}{matching.length ? "可选择关联已有流水。" : "请核对归属账本和记账记录。"}
        </VibeNotice>
      ) : selectionExpired ? (
        <VibeNotice tone="info" role="status">可关联流水已变化，请重新选择计账方式。</VibeNotice>
      ) : <p className="trend-note">{matching.length
        ? "已有同日同额流水。若是同一笔，请选择关联，避免重复计入本金。"
        : "确认这笔资金是否已包含在导入历史内。原始记录始终保留。"}</p>}
    </ActionDialog>
  );
}
