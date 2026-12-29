import { datePattern } from "@/shared/assistant-input";
import { investmentBook } from "@/domain/investment-books";
import type { FundingCard, FundingFields } from "@/shared/assistant";
import { isCalendarDay } from "@/shared/guards";
import type { AppServices } from "../app-services";
import { literalAmount, statedCurrency } from "./funding";
import { bookNames, datesIn, recordDay } from "./query";
import { activeRows, filterRows, manualChoices, manualNames, presentRow, reference, rowKind, rowTarget } from "./records";

const referencePattern = /#([a-f0-9]{16})(?![a-f0-9])/i;
const amendment = /作废|删除|撤销|删掉|更正|修改|改成|改为|改到|改一下/;
const valuation = /估值|资产金额|整账金额|资产总额|总资产|账户余额|总市值/;
export function journalIntent(text: string, previous?: FundingCard) {
  if (
    /比如|例如|不要|先别|假如|如果|假设|计划|准备|打算|别记|不记|取消|没发生|还没|查一下|查看|查查|给我看看|多少|有哪些|统计|查询|明细|列表|[?？]|有没有|如何|怎么样|能不能|是否|记录过/.test(
      text,
    )
  )
    return null;
  if (
    previous?.state === "pending" &&
    !referencePattern.test(text) &&
    !/作废|删除|撤销|删掉|已保存|上一笔|那笔/.test(text) &&
    /改成|改为|更正为|改到|说错了|应该是/.test(text)
  ) {
    return previous.fields.target || previous.fields.kind === "valuation" ? "changeDraft" : null;
  }
  if (amendment.test(text) && (referencePattern.test(text) || /入金|出金|记录|账本|估值|上一笔|那笔|流水/.test(text)))
    return /作废|删除|撤销|删掉/.test(text) ? "void" : "correct";
  if (
    valuation.test(text) &&
    !/(?:估值|总额|余额|市值|总资产)的?记录(?:$|[，,。 ]|第\d+页)/.test(text.trim()) &&
    /记|录入|更新|补|填|设为|(?:是|为)\s*\d/.test(text)
  )
    return "valuation";
  return null;
}
function valuesIn(text: string) {
  const rest = text.replaceAll(datePattern, " ").replace(referencePattern, " ");
  if (/[负−%亿]|-\s*\d|\d\s*[,，]\s*\d/.test(rest)) return [""];
  return (rest.match(/(?:\d+(?:\.\d+)?\s*(?:万|千|[kK])?|[一二两三四五六七八九][十百千万])/g) ?? []).map((value) =>
    /^0(?:\.0+)?$/.test(value.trim()) ? "0" : literalAmount(value.trim()),
  );
}
type JournalIntent = NonNullable<ReturnType<typeof journalIntent>>;
export async function prepareJournal(
  services: Pick<AppServices, "investmentBooks" | "manualAssetRecords" | "assetSources">,
  intent: JournalIntent,
  question: string,
  today: string,
  previous?: FundingCard,
  account?: string,
) {
  const [raw, note] = question.normalize("NFKC").split(/备注(?:为|是)?[: ]*/u, 2);
  const text = raw.replace(/(?<=\d),(?=\d{3}(?!\d))/g, "");
  const normalized =
    intent === "correct"
      ? text.replace(/((?:更正|修改|调整).+?)(?<!改|正|调|整)为(?=\s*[\d昨今前一二三四五六七八九])/, "$1改为")
      : text;
  const [what, next, extra] = normalized.split(/(?:更正|修改|调整|改|变)(?:为|到|成)|应该是|说错了[, ]*/);
  if (
    extra !== undefined ||
    (next && (datesIn(next, today).length > 1 || bookNames(next).some((book) => !bookNames(what).includes(book))))
  )
    return { issue: "请一次更正一笔，不能更换原记录的账本。" };
  const unit = statedCurrency(text.replace(referencePattern, ""));
  const books = bookNames(what);
  const dates = datesIn(what, today);
  const [state, balances] = await Promise.all([
    services.investmentBooks.readStoredInvestmentBooks(),
    services.manualAssetRecords.list(),
  ]);
  if (
    books.length > 1 ||
    dates.length > 1 ||
    (text.match(/#/g)?.length ?? 0) > 1 ||
    /全部|所有|批量|一起|各记|分别/.test(text)
  )
    return { issue: "一次只能核对一笔，请先查出入金或估值明细并选择一条。" };
  let fields: FundingFields;
  let issue: string | undefined;
  if (intent === "correct" || intent === "void") {
    const ref = text.match(referencePattern)?.[1].toLowerCase();
    const amounts = valuesIn(what);
    if (
      amounts.length > 1 ||
      amounts[0] === "" ||
      (!ref && !dates.length && /上周|上月|上个月|去年|天前|星期|上个星期|周[一二三四五六日天]/.test(what))
    )
      return { issue: "请先查出入金或估值明细，再选择要处理的那一笔。" };
    const kind = rowKind(what);
    if (!ref && kind === "all" && !/上一笔|最后一笔|最近一笔/.test(what))
      return { issue: "请明确是入金、出金还是估值，或先查记录再选择。" };
    let rows = filterRows(activeRows(state, balances), { kind, book: books[0], day: dates[0], amount: amounts[0] });
    if (account) rows = rows.filter(row => row.origin === "balance" && row.sourceId === account);
    if (ref) rows = rows.filter((row) => reference(row) === ref);
    if (!rows.length) return { issue: "没有找到符合描述的生效记录。请重新查出入金或估值明细，再选择一笔。" };
    if (!ref && /上一笔|最近一笔|最后一笔/.test(what)) rows = rows.slice(0, 1);
    if (rows.length !== 1) {
      const names = rows.some((row) => row.origin === "balance") ? await manualNames(services) : undefined;
      return {
        records: rows.slice(0, 10).map((row) => presentRow(row, names)),
        size: rows.length,
        page: 1,
        scope: "请选择一条记录",
        basis: "有多笔符合描述的记录，需选中一条，未发生写入。",
      };
    }
    const row = rows[0];
    if (!presentRow(row).editable || row.currency === "HKD")
      return { issue: "同步估值或待折算的原件不能在这里改动，请到收益页核对。" };
    fields = {
      bookId: row.bookId,
      kind: row.kind,
      day: row.day,
      amount: row.amount,
      currency: row.currency,
      note: "",
      target: rowTarget(row, intent),
    };
  } else if (intent === "changeDraft" && previous?.state === "pending") {
    fields = { ...previous.fields };
    if (fields.target?.mode === "void") return { issue: "请先取消作废卡，再选择要更正的记录。" };
  } else {
    const bookId = books[0] ?? null;
    const amounts = valuesIn(text);
    fields = {
      bookId,
      day: recordDay(text, today, today),
      currency: bookId ? investmentBook(bookId).currency : unit === "other" ? null : unit,
      kind: "valuation",
      amount: amounts.length === 1 ? amounts[0] : "",
      note: note?.trim() ?? "",
    };
  }
  if (next && intent !== "void") {
    const replacement = datesIn(next, today);
    if (replacement.length === 1) fields.day = replacement[0];
    const amounts = valuesIn(next);
    if (amounts.length) fields.amount = amounts.length === 1 ? amounts[0] : "";
  }
  if (note && intent !== "void") fields.note = note.trim();
  if (intent !== "void" && unit && unit !== fields.currency) {
    fields.amount = "";
    issue = "请按账本币种填写实际金额，未自动换汇。";
  }
  if (!isCalendarDay(fields.day) || fields.day > today) fields.day = "";
  if (fields.kind === "valuation" && fields.bookId === "a-shares" && (!fields.target || fields.target.balance)) {
    if (fields.target && fields.day !== fields.target.day)
      return { issue: "A股账户余额按日记录。如需移到其他日期，请先按新日期记录，再核对旧记录。" };
    const choices = state && fields.day ? manualChoices(state, balances, fields.day) : [];
    const options = choices.filter(c => (!account || c.source === account) && (!fields.target || c.display === fields.target.balance));
    if (!options.length) return { issue: "请提供有效日期，并确认当天有纳入 A 股账本的手工证券账户。" };
    fields.account = options.length === 1 ? options[0].key : undefined;
    const names = await manualNames(services);
    const accounts = options.map(({ key, source, display, current }) => {
      const name = names.get(source) ?? display;
      return { key, name, label: name + (current ? " · 原金额 " + current.amount + " CNY" : "") };
    });
    return { state: "pending" as const, fields, accounts, issue };
  }
  return { state: "pending" as const, fields, issue };
}
