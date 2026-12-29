import { createHash } from "node:crypto";
import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import type { AppServices } from "../app-services";
import { isBookRecordInScope, investmentBook, type BookRecord, type InvestmentBookState } from "@/domain/investment-books";
import { isBookMemberOnDay } from "@/domain/source-investment-book";
import type { ManualAssetRecord } from "@/domain/manual-asset-records";
import { decimalAdd, decimalCompare, decimalSubtract } from "@/domain/decimal";
import { recordLabels, type RecordKind, type RecordTarget } from "@/shared/assistant";
import { bounds, includesBook, type PeriodQuery } from "./query";

type SavedRow = BookRecord & { kind: RecordKind };
type Balance = ManualAssetRecord & { kind: "valuation"; bookId: "a-shares"; origin: "balance"; display: string };
type Row = SavedRow | Balance;
export function reference(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);
}

// 自定义账户名仅用于所有者界面，不参与引用计算或发送给模型。
export async function manualNames(services: Pick<AppServices, "assetSources">) {
  const sources = (await services.assetSources.list()).filter((source) => source.kind === "manual");
  return new Map(sources.map((source) => [source.id, assetSourceDisplayName(source)]));
}

export function manualChoices(state: InvestmentBookState, balances: ManualAssetRecord[], day: string) {
  return state.members
    .filter((m) => m.bookId === "a-shares" && m.confirmed)
    .flatMap((member, i) => {
      if (!isBookMemberOnDay(member, day)) return [];
      const current = balances.find((r) => r.sourceId === member.sourceId && r.day === day);
      if (current && current.currency !== "CNY") return [];
      const display = "A股账户 " + (i + 1);
      return [
        {
          key: reference([member, day, current]),
          source: member.sourceId,
          current,
          display,
        },
      ];
    });
}

// 沿用收益页的三种记录。期初本金和同步原件不能通过助手改写。
export function activeRows(state: InvestmentBookState | undefined, balances: ManualAssetRecord[] = []): Row[] {
  if (!state) return [];
  const records = state.records.filter(
    (row): row is SavedRow => row.kind !== "opening" && !row.voidedAt && isBookRecordInScope(row, state.members),
  );
  const accounts = state.members.filter((m) => m.bookId === "a-shares" && m.confirmed);
  const entries = balances.flatMap((row): Balance[] => {
    const index = accounts.findIndex((m) => m.sourceId === row.sourceId && isBookMemberOnDay(m, row.day));
    if (index < 0) return [];
    return [{ ...row, kind: "valuation", bookId: "a-shares", origin: "balance", display: "A股账户 " + (index + 1) }];
  });
  return [...records, ...entries].sort((a, b) => b.day.localeCompare(a.day) || b.recordedAt.localeCompare(a.recordedAt));
}

export type RowFilter = RecordKind | "funds" | "all";
export function filterRows(
  rows: Row[],
  filter: {
    kind: RowFilter;
    book?: PeriodQuery["book"];
    day?: string;
    amount?: string;
  },
) {
  return rows.filter(
    (row) =>
      includesBook(filter.book, row.bookId) &&
      (filter.kind === "all" || row.kind === filter.kind || (filter.kind === "funds" && row.kind !== "valuation")) &&
      (!filter.day || row.day === filter.day) &&
      (!filter.amount || decimalCompare(filter.amount, row.amount) === 0),
  );
}
export function rowTarget(row: Row, mode: RecordTarget["mode"]): RecordTarget {
  return {
    reference: reference(row),
    kind: row.kind,
    day: row.day,
    amount: row.amount,
    currency: row.currency,
    mode,
    ...(row.origin === "balance" && { balance: row.display }),
  };
}
export function presentRow(row: Row, names?: Map<string, string>) {
  const book = investmentBook(row.bookId);
  const editable = row.origin !== "provider" && row.currency === book.currency;
  const label =
    row.kind !== "valuation"
      ? recordLabels[row.kind]
      : row.origin === "provider"
        ? "同步估值"
        : row.origin === "balance"
          ? "账户估值"
          : row.origin === "import"
            ? "导入估值"
            : "手工估值";
  return {
    reference: reference(row),
    editable,
    day: row.day,
    kind: row.kind,
    label,
    book: row.origin === "balance" ? (names?.get(row.sourceId) ?? row.display) : book.name,
    currency: row.currency,
    amount: row.amount,
    origin: row.origin,
  };
}

// 按全部命中记录汇总，翻页不改变合计。估值是某个时点的金额，不能累加。
function recordSummary(rows: Row[], kind: RowFilter) {
  if (kind === "valuation") return "共 " + rows.length + " 条估值，按日期倒序排列。各次估值单独展示，不累加。";
  if (kind === "all") {
    const valuations = rows.filter((row) => row.kind === "valuation").length;
    return "共 " + (rows.length - valuations) + " 笔出入金、" + valuations + " 条估值。";
  }
  const totals = new Map<string, { incoming: string; outgoing: string }>();
  for (const row of rows) {
    if (row.kind === "valuation") continue;
    const sum = totals.get(row.currency) ?? { incoming: "0", outgoing: "0" };
    const side = row.kind === "deposit" ? "incoming" : "outgoing";
    sum[side] = decimalAdd(sum[side], row.amount);
    totals.set(row.currency, sum);
  }
  const values = Array.from(
    totals,
    ([currency, { incoming, outgoing }]) =>
      (kind === "deposit"
        ? "入金 " + incoming
        : kind === "withdrawal"
          ? "出金 " + outgoing
          : "入金 " + incoming + "，出金 " + outgoing + "，净流入 " + decimalSubtract(incoming, outgoing)) +
      " " +
      currency,
  );
  return "共 " + rows.length + " 笔，" + values.join("。另有") + "。";
}

export function recordList(
  rows: Row[],
  query: PeriodQuery,
  today: string,
  kind: RowFilter,
  page: number,
  names?: Map<string, string>,
) {
  const list = filterRows(rows, { kind, book: query.book });
  const range = bounds(query, today, list.at(-1)?.day ?? today);
  if (!range) return { issue: "查询日期不正确，请提供不晚于今天的起止日期。" };
  const shown = list.filter((row) => row.day >= range.startDay && row.day <= range.endDay);
  const start = (page - 1) * 10;
  const book = Array.isArray(query.book)
    ? query.book.map((id) => investmentBook(id).name).join("、")
    : query.book && query.book !== "all"
      ? investmentBook(query.book).name
      : "全部账本";
  const scope =
    kind === "all"
      ? "账本记录"
      : kind === "funds"
        ? "出入金明细"
        : kind === "valuation"
          ? "估值明细"
          : recordLabels[kind] + "明细";
  const size = shown.length;
  const records = shown.slice(start, start + 10).map((row) => presentRow(row, names));
  return {
    ...range,
    page,
    size,
    book,
    scope,
    records,
    summary: records.length ? recordSummary(shown, kind) : undefined,
    next: start + 10 < size ? range.startDay + " 至 " + range.endDay + " " + book + scope + " 第" + (page + 1) + "页" : null,
    issue: !size
      ? "这个范围没有匹配的生效记录。可换一个账本或扩大日期范围。"
      : !records.length
        ? "已超出最后一页，请查看前一页。"
        : null,
    basis: "按日期倒序列出已有出入金和估值原始记录。账户金额和整账估值不可相加。不要把当前页小计当作全部金额。",
  };
}

export function rowKind(text: string): RowFilter {
  if (/出入金|入出金|资金(流水|明细|记录)|入金.*出金|出金.*入金/.test(text)) return "funds";
  if (/入金|转入|存入/.test(text)) return "deposit";
  if (/出金|转出|取出/.test(text)) return "withdrawal";
  if (/估值|手工总额|资产金额|账户余额|总市值/.test(text)) return "valuation";
  return /流水/.test(text) ? "funds" : "all";
}
