import { createHash } from "node:crypto";
import { z } from "zod";
import { investmentBook } from "@/domain/investment-books";
import { decimalCompare } from "@/domain/decimal";
import { isSourceInvestmentRecordAmount } from "@/domain/source-investment-records";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { isCalendarDay } from "@/shared/guards";
import { recordKinds, recordLabels, type FundingCard, type FundingFields, type RecordCheck } from "@/shared/assistant";
import type { InvestmentBookLedger } from "../investment-books";
import type { RecordBalance } from "../persistence/sqlite-assistant-store";
import { AssistantError } from "./errors";
import { activeRows, manualChoices, presentRow, reference } from "./records";

export const decision = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("cancel"), answerId: z.uuid() }),
  z.strictObject({ action: z.literal("void"), answerId: z.uuid() }),
  z.strictObject({
    action: z.literal("confirm"),
    answerId: z.uuid(),
    duplicate: z.string().length(64).optional(),
    bookId: z.enum(["us-stocks", "a-shares", "crypto"]),
    kind: z.enum(recordKinds),
    day: z.string(),
    currency: z.enum(["USD", "CNY"]),
    amount: z.string().max(30),
    note: z.string().trim().max(1000),
    account: z.string().length(16).optional(),
  }),
]);

type Decision = Exclude<z.infer<typeof decision>, { action: "cancel" }>;
type Resolution = { duplicate: string } | { card: Extract<FundingCard, { state: "saved" }>; text: string };
function receipt(fields: FundingFields, text: string, check: RecordCheck, accountName?: string): Resolution {
  return { card: { state: "saved", check, accountName, fields: { ...fields, note: "" } }, text };
}
function confirmation(data: Decision, related: unknown[]) {
  if (data.action !== "confirm" || !related.length) return null;
  const { duplicate, ...payload } = data;
  const key = createHash("sha256")
    .update(JSON.stringify([payload, related]))
    .digest("hex");
  return key === duplicate ? null : { duplicate: key };
}

// 操作目标、原始记录和账户版本由服务端读取。确认请求只能修改卡片上允许编辑的字段。
export function decideRecord(
  data: Decision,
  at: string,
  ledger: InvestmentBookLedger,
  draft: Extract<FundingCard, { state: "pending" }>,
  recordBalance?: RecordBalance,
): Resolution {
  const { target, kind: proposed } = draft.fields;
  const accountName = draft.accounts?.find(
    (option) => option.key === (data.action === "confirm" ? data.account : draft.fields.account),
  )?.name;
  const state = ledger.read();
  const previous =
    target &&
    activeRows(state, target.balance ? ledger.manualBalances() : []).find((row) => reference(row) === target.reference);
  if (
    target &&
    (!previous || previous.kind !== target.kind || previous.bookId !== draft.fields.bookId || !presentRow(previous).editable)
  )
    throw new AssistantError("原记录已变化，请重新查流水并选择记录。");
  if (data.action === "void") {
    if (!previous || target?.mode !== "void") throw new AssistantError("请从流水选择需要作废的记录。");
    if (previous.origin === "balance") {
      if (!recordBalance) throw new AssistantError("无法修改对应的手工账户，请重新核对。");
      recordBalance.deleteManualRecord(previous.sourceId, previous.day, previous, at);
      return receipt(
        draft.fields,
        "已删除所选账户当天的手工余额。",
        { recordSource: previous.sourceId, recordDay: previous.day },
        accountName,
      );
    }
    ledger.void(previous.bookId, previous.id, previous, at);
    return receipt(draft.fields, "已作废这笔" + recordLabels[previous.kind] + "，保留了原记录。", { recordId: previous.id });
  }
  const { bookId, day, kind, amount, currency, answerId: id } = data;
  const book = investmentBook(bookId);
  const flow = kind === "deposit" || kind === "withdrawal";
  if (
    target?.mode === "void" ||
    (previous && (bookId !== previous.bookId || previous.kind !== kind)) ||
    (!previous && (flow ? proposed === "valuation" : kind !== proposed))
  )
    throw new AssistantError("记录类型或目标已变化，请重新生成卡片。");
  if (currency !== book.currency) throw new AssistantError("请填写" + book.name + "账本的 " + book.currency + " 金额。");
  if (!isCalendarDay(day) || day > shanghaiDay(at)) throw new AssistantError("请填写今天或以前的有效日期。");
  if (!isSourceInvestmentRecordAmount(amount, kind)) throw new AssistantError("请核对金额，最多八位小数。");
  const note = data.note || previous?.note || "";
  if (previous && day === previous.day && !decimalCompare(amount, previous.amount) && note === (previous.note ?? ""))
    throw new AssistantError("更正内容和原记录相同，请修改后再确认。");
  const fields: FundingFields = { bookId, day, kind, amount, currency, note: "", ...(target && { target }) };
  if (previous?.origin === "balance" && (day !== previous.day || data.account !== draft.fields.account))
    throw new AssistantError("账户或日期已变化，请重新选择记录。");
  let check: RecordCheck = { recordId: id };
  if (kind === "valuation" && bookId === "a-shares" && (!previous || previous.origin === "balance")) {
    const choice = manualChoices(state, ledger.manualBalances(), day).find((c) => c.key === data.account);
    if (!choice || !recordBalance || !draft.accounts?.some((c) => c.key === choice.key))
      throw new AssistantError("当日账户或金额已变化，请按实际日期重新生成 A 股估值卡。");
    const duplicate = confirmation(data, choice.current && !previous ? [choice.current] : []);
    if (duplicate) return duplicate;
    const value = ledger.saveAsset({
      entry: "book",
      sourceId: choice.source,
      previous: choice.current ?? null,
      value: { amount, currency, day, note: note || choice.current?.note || "" },
      capturedAt: at,
    });
    if (!value) throw new AssistantError("当天金额没有变化，无需保存。");
    recordBalance.recordManual(choice.source, value, at);
    fields.account = choice.key;
    check = { recordSource: choice.source, recordDay: day };
  } else if (flow && !previous) {
    const duplicate = ledger.confirmFunding(bookId, { id, day, kind, amount, currency, note }, at, data.duplicate);
    if (duplicate) return { duplicate };
  } else {
    if (previous?.origin === "balance") throw new AssistantError("账户类型已变化，请重新选择记录。");
    if (flow) {
      const duplicate = confirmation(
        data,
        state.records.filter(
          (r) =>
            r.id !== previous?.id &&
            !r.voidedAt &&
            r.bookId === bookId &&
            r.day === day &&
            r.kind === kind &&
            r.currency === currency &&
            !decimalCompare(r.amount, amount),
        ),
      );
      if (duplicate) return duplicate;
    }
    ledger.save(
      bookId,
      {
        id,
        day,
        kind,
        amount,
        currency,
        note,
        ...(previous && { replacesId: previous.id, previous }),
        ...(book.automatic && kind === "valuation" && { valuationSource: "manual" }),
      },
      at,
    );
  }
  return receipt(
    fields,
    "已" + (previous ? "更正" : "保存") + "一笔" + book.name + recordLabels[kind] + "。",
    check,
    accountName,
  );
}
