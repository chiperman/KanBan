"use client";

import { decimalCompare } from "@/domain/decimal";
import { INVESTMENT_BOOKS, investmentBook } from "@/domain/investment-books";
import { isSourceInvestmentRecordAmount } from "@/domain/source-investment-records";
import { recordLabels as labels, type FundingCard, type FundingFields } from "@/shared/assistant";
import { isCalendarDay } from "@/shared/guards";
import { formatRecordedAmount } from "../asset-price-display";
import { managedRecordsHref } from "../investment-books/navigation";
import { formatShanghaiDateTime } from "../shanghai-date-time";
import { VibeAmountField } from "../vibe/vibe-amount-field";
import { VibeButton, VibeLink } from "../vibe/vibe-button";
import { VibeDateField } from "../vibe/vibe-date-field";
import { VibeField, VibeSelectField } from "../vibe/vibe-field";
import { VibeIcon } from "../vibe/vibe-icon";
import { VibeNotice } from "../vibe/vibe-notice";
import { VibeSegmentedControl } from "../vibe/vibe-segmented-control";
import type { FundingEditor } from "./use-funding";

const books = INVESTMENT_BOOKS.map((book) => ({ value: book.id, label: book.name }));
const directions = [
  { value: "deposit", label: labels.deposit },
  { value: "withdrawal", label: labels.withdrawal },
] as const;

type Accounts = Extract<FundingCard, { state: "pending" }>["accounts"];

function Fields({
  fields,
  accounts,
  disabled,
  max,
  change,
}: {
  accounts?: Accounts;
  fields: FundingFields;
  disabled: boolean;
  max: string;
  change(next: FundingFields): void;
}) {
  const { bookId, kind, currency, amount, day, note } = fields;
  const locked = !!fields.target;
  const flow = !kind || kind === "deposit" || kind === "withdrawal";
  return (
    <>
      <div className="assistant-row">
        <strong>
          {locked ? "更正" : "记一笔"}
          {kind && (locked || !flow) ? labels[kind] : ""}
        </strong>
        {!locked && flow && (
          <VibeSegmentedControl
            label="出入金方向"
            options={directions}
            disabled={disabled}
            value={kind}
            onValueChange={(kind) => change({ ...fields, kind })}
          />
        )}
      </div>
      <div className="assistant-funding-fields">
        <VibeSelectField
          fieldId="assistant-book"
          value={bookId}
          label="账本"
          disabled={disabled || locked || !!accounts}
          options={kind === "valuation" && !accounts && !locked ? books.filter((b) => b.value !== "a-shares") : books}
          onValueChange={(bookId) => {
            const next = investmentBook(bookId).currency;
            change({ ...fields, bookId, currency: next, amount: currency && next !== currency ? "" : amount });
          }}
        />
        <VibeDateField
          fieldId="assistant-day"
          value={day}
          label="日期"
          disabled={disabled || !!accounts}
          max={max}
          onValueChange={(day) => change({ ...fields, day })}
        />
        {accounts && (
          <VibeSelectField
            fieldId="assistant-account"
            label="估值账户"
            value={fields.account ?? null}
            disabled={disabled}
            options={accounts.map((item) => ({ value: item.key, label: item.label }))}
            onValueChange={(account) => change({ ...fields, account })}
          />
        )}
        <VibeAmountField
          fieldId="assistant-amount"
          label={currency ? "金额（" + currency + "）" : "金额"}
          kind={accounts ? "balance" : (kind ?? "deposit")}
          value={amount}
          disabled={disabled}
          onValueChange={(amount) => change({ ...fields, amount })}
        />
        <VibeField
          fieldId="assistant-note"
          label="备注（选填）"
          value={note}
          maxLength={1000}
          disabled={disabled}
          onChange={(event) => change({ ...fields, note: event.target.value })}
        />
      </div>
    </>
  );
}

function Summary({ fields }: { fields: FundingFields }) {
  const { bookId, kind, amount, currency, day, note } = fields;
  return (
    <>
      <div className="assistant-row">
        <strong>
          {bookId ? investmentBook(bookId).name : "未选账本"} · {kind ? labels[kind] : "出入金"}
        </strong>
        <time dateTime={day}>{day}</time>
      </div>
      <div className="assistant-funding-amount">
        <strong>{amount ? formatRecordedAmount(amount) : "—"}</strong> {currency}
      </div>
      {note && <span>{note}</span>}
    </>
  );
}

export function Funding({
  id,
  card,
  editor,
  disabled,
}: {
  id: string;
  card: FundingCard;
  editor?: FundingEditor;
  disabled: boolean;
}) {
  if (card.state === "cancelled" || (card.state === "pending" && !editor)) return null;
  const fields = editor?.fields ?? card.fields;
  const { bookId, kind, day, amount, currency } = fields;
  const voiding = fields.target?.mode === "void";
  const deleting = voiding && !!fields.target?.balance;
  const accounts = card.state === "pending" ? card.accounts : undefined;
  const account = accounts?.find((item) => item.key === fields.account);
  const accountLabel = card.state === "saved" ? card.accountName : voiding || fields.target ? account?.name : account?.label;
  const href = managedRecordsHref(
    kind === "valuation" ? "valuations" : "funds",
    bookId ?? undefined,
    card.state === "saved" ? card.check : voiding || fields.account ? undefined : { recordId: id },
  );
  const max = formatShanghaiDateTime(new Date()).slice(0, 10);
  const unchanged =
    fields.target?.mode === "correct" &&
    fields.target.day === day &&
    !fields.note.trim() &&
    isSourceInvestmentRecordAmount(amount, "valuation") &&
    decimalCompare(fields.target.amount, amount) === 0;
  const valid =
    !unchanged &&
    !!bookId &&
    !!kind &&
    isCalendarDay(day) &&
    day <= max &&
    currency === investmentBook(bookId).currency &&
    isSourceInvestmentRecordAmount(amount, kind) &&
    fields.note.length <= 1000 &&
    (!accounts || (account && /^\d+(?:\.\d{1,2})?$/.test(amount)));
  const state = editor?.state;
  const editing = !voiding && !!editor && !editor.expired && (state?.editing || !valid);
  const locked = disabled || !!state?.working || !!state?.check;
  const check = (
    <VibeLink href={href} target="_blank" rel="noopener" variant="text" size="compact">
      查看记录
      <VibeIcon name="arrow-up-right" still />
    </VibeLink>
  );

  // 日期框可暂存未通过校验的文本，绑定值仍可能是上一次有效日期。收起或提交前检查原生表单。
  return (
    <form
      className="assistant-funding"
      aria-label={card.state === "saved" ? "记账回执" : "确认记账"}
      onSubmit={(event) => event.preventDefault()}
      onInvalid={(event) => {
        event.preventDefault();
        if (event.target instanceof HTMLInputElement) event.target.focus();
      }}
    >
      {fields.target && !voiding && (
        <span className="assistant-hint">
          原记录 · {fields.target.day} {fields.target.amount} {fields.target.currency}
        </span>
      )}
      {editing && editor ? (
        <Fields accounts={accounts} fields={fields} disabled={locked} max={max} change={editor.change} />
      ) : (
        <Summary fields={fields} />
      )}
      {accountLabel && !editing && <span className="assistant-hint">{accountLabel}</span>}
      {voiding && !editor?.expired && card.state === "pending" && (
        <VibeNotice tone="warning">
          {deleting
            ? "将删除该账户当天的手工余额，可能改变总资产和收益。此操作不可撤销。"
            : "作废后不再计入账本，保留原记录。"}
        </VibeNotice>
      )}
      {kind === "valuation" && !voiding && !editor?.expired && card.state === "pending" && (
        <span className="assistant-hint">
          {accounts ? "更新所选账户当天的资产金额。" : "采用手工金额计算当天账本收益，保留同步原值。"}
        </span>
      )}
      {card.state === "saved" ? (
        <div className="assistant-row assistant-funding-actions">
          <span role="status">
            <VibeIcon name="check" still />
            {deleting ? "已删除" : voiding ? "已作废" : fields.target ? "已更正" : "已保存"}
          </span>
          {check}
        </div>
      ) : (
        editor && (
          <>
            {state?.problem ? (
              <VibeNotice tone="error" role="alert">
                {state.problem}
              </VibeNotice>
            ) : editor.expired ? (
              <VibeNotice tone="warning" role="status">
                原模型连接已变更，草稿未保存。可以取消，或选好模型后重新发送原问题。
              </VibeNotice>
            ) : fields.note.length > 1000 ? (
              <VibeNotice tone="warning" role="status">
                备注最多 1000 字，请精简后再保存。
              </VibeNotice>
            ) : state?.duplicate ? (
              <VibeNotice tone="warning" role="alert">
                {accounts ? "当天已有金额，确认更新这个账户的估值吗？" : "当天已有相似记录，请再次核对。"}
              </VibeNotice>
            ) : (
              !state?.fields &&
              card.issue && (
                <VibeNotice tone="warning" role="status">
                  {card.issue}
                </VibeNotice>
              )
            )}
            <div className="assistant-row assistant-funding-actions">
              {state?.check ? (
                <>
                  {check}
                  <VibeButton
                    type="button"
                    variant="primary"
                    size="compact"
                    disabled={disabled || editor.busy}
                    onClick={() => void editor.decide("check")}
                  >
                    重新核对
                  </VibeButton>
                </>
              ) : (
                <>
                  <VibeButton
                    type="button"
                    variant="text"
                    size="compact"
                    disabled={locked}
                    onClick={() => void editor.decide("cancel")}
                  >
                    {state?.working === "cancel" ? "取消中…" : editor.expired ? "取消草稿" : "取消"}
                  </VibeButton>
                  {editor.expired ? check : <div className="assistant-actions">
                    {!voiding && (!editing || valid) && (
                      <VibeButton
                        type="button"
                        variant="text"
                        size="compact"
                        disabled={locked}
                        onClick={(event) => {
                          if (!editing || event.currentTarget.form?.reportValidity()) editor.edit(!editing);
                        }}
                      >
                        {editing ? "收起" : "修改"}
                      </VibeButton>
                    )}
                    <VibeButton
                      type="button"
                      variant={voiding ? "outline" : "primary"}
                      tone={voiding ? "danger" : "default"}
                      size="compact"
                      disabled={locked || !valid}
                      onClick={(event) => {
                        if (event.currentTarget.form?.reportValidity()) void editor.decide(voiding ? "void" : "confirm");
                      }}
                    >
                      {voiding
                        ? state?.working === "void"
                          ? "处理中…"
                          : deleting
                            ? "确认删除"
                            : "确认作废"
                        : state?.working === "confirm"
                          ? "保存中…"
                          : fields.target
                            ? "确认更正"
                            : state?.duplicate
                              ? accounts
                                ? "确认更新"
                                : "确认另记一笔"
                              : "确认保存"}
                    </VibeButton>
                  </div>}
                </>
              )}
            </div>
          </>
        )
      )}
    </form>
  );
}
