import { datePattern } from "@/shared/assistant-input";
import { tool } from "ai";
import { z } from "zod";
import { decimalCompare, decimalMultiply } from "@/domain/decimal";
import { investmentBook } from "@/domain/investment-books";
import { bookNames, recordDay } from "./query";
import { isSourceInvestmentRecordAmount } from "@/domain/source-investment-records";
import type { FundingCard, FundingFields } from "@/shared/assistant";
import { suggestionSchema } from "./suggestions";

const extraction = z.object({
  book: z.enum(["us-stocks", "a-shares", "crypto"]).nullish().describe("原文明示的账本，不能由币种猜测"),
  kind: z.enum(["deposit", "withdrawal"]).nullish().describe("外部资金流入 deposit 或流出 withdrawal"),
  amount: z
    .union([z.string().max(60), z.number()])
    .nullish()
    .describe("原文金额，不含币种，保留所有小数位"),
  currency: z.string().max(12).nullish().describe("原文明示的币种，如 USD、CNY、HKD。不做换算"),
  date: z.string().max(30).nullish().describe("用户指定的日期短语，没有则省略"),
  suggestions: suggestionSchema,
});

const moneyWords =
  /[-−+]?\s*(?:\d[\d,]*(?:\.\d+)?\s*(?:万|千|[kK])?|\.\d+|[零一二两三四五六七八九十百千万点]*[十百千万][零一二两三四五六七八九十百千万点]*)/g;

export function literalAmount(value: string) {
  // 只接受单一、可核对的金额。中文复合数字有口语歧义时留空，不能拼接为新的金额。
  const spoken = /^([一二两三四五六七八九])([十百千万])$/.exec(value);
  if (spoken)
    return (
      String("一二三四五六七八九".indexOf(spoken[1].replace("两", "二")) + 1) + "0".repeat("十百千万".indexOf(spoken[2]) + 1)
    );
  const match = /^(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?\s*(万|千|[kK])?$/.exec(value);
  if (!match) return "";
  const digits = match[1].replaceAll(",", "") + (match[2] ?? "");
  if (!isSourceInvestmentRecordAmount(digits, "deposit")) return "";
  const amount = match[3] ? decimalMultiply(digits, match[3] === "万" ? "10000" : "1000") : digits;
  return isSourceInvestmentRecordAmount(amount, "deposit") ? amount : "";
}

export function statedCurrency(text: string) {
  const usd = /美元|美金|美刀|刀|USD(?![TC])|\$/i.test(text);
  const cny = /人民币|CNY|RMB|¥|(?<!美|港|欧|日|澳|加|新|韩)元/i.test(text);
  if (
    (usd && cny) ||
    /港[币元]|HKD|USDT|USDC|欧元|EUR|英镑|日元|日币|澳元|加元|新元|韩元|BTC|ETH|[€£]/i.test(text) ||
    /(?:\d\s*[A-Z]{3,5}|[A-Z]{3,5}\s*\d)/i.test(text.replace(/USD|CNY|RMB/gi, ""))
  )
    return "other";
  return usd ? "USD" : cny ? "CNY" : null;
}

// 模型只负责选择动作、提取字段。原文和待确认的上一张卡是核对依据，不能沿用历史回答中的金额。
export function fundingRequest(question: string, today: string, last?: FundingCard) {
  const [raw, note] = question
    .normalize("NFKC")
    .trim()
    .split(/备注(?:为|是)?[: ]*/u, 2);
  const text = raw.trim().replace(/[,。]$/, "");
  const request = /记一笔|记个账|帮我记|记下|记入|记一下|记录一笔|记账|入账|录入|补记|登记/.test(text);
  const correction =
    last?.state === "pending" &&
    !last.fields.target &&
    (!last.fields.kind || last.fields.kind === "deposit" || last.fields.kind === "withdrawal") &&
    !/再记|另一|新增/.test(text) &&
    (/[改换][成为到]|改一下|更正为|调整为|应该是|说错了|补充/.test(text) ||
      /^(是|金额|账本|日期|时间|美股|A股|虚拟货币|昨天|今天|\d)/i.test(text));
  const flow = text.replaceAll("出入金", "");
  const incoming = /入金|转入|存入|存了|汇入|打入|入了金|到账|充值|充了/.test(flow);
  const outgoing = /出金|转出|取出|取了|汇出|出了金|提现/.test(flow);
  const previous = correction && ((!incoming && !outgoing) || /改|换成|更正|补充|说错/.test(text)) ? last.fields : undefined;
  if (
    /假如|如果|假设|比如|例如|计划|打算|准备|不要记|别记|没有|没入金|没出金|未到账|还没|无需|不想|先不|取消|作废|删除|撤销|划转|互转|分红|买入|卖出|持仓|涨|跌|风险|仓位|配置|净流入|净投入|收益|盈亏|多少|统计|查询|查看|查一下|查查|看一下|有没有|了吗|如何|怎么|为什么|记录过|影响|是否/.test(
      text,
    ) ||
    (!request && /[?？]|吗|明细|流水|总共|一共|汇总|分析|最近|本月|今年|上个月|上月|近\s*\d+\s*天/.test(text))
  )
    return null;

  const books = bookNames(text);
  const money = text.replace(datePattern, " ").replace(/,(?!\d{3}(?:\D|$))/g, " ");
  const figures = money.match(moneyWords)?.map((value) => value.trim()) ?? [];
  const required = !!previous || request || ((incoming || outgoing) && (!!figures.length || /了/.test(text)));
  if (!required && (!books.length || !figures.length)) return null;

  function prepare(hint: Partial<z.infer<typeof extraction>> = {}): Extract<FundingCard, { state: "pending" }> {
    const multiple = books.length > 1 || (incoming && outgoing);
    const bookId = hint.book && books.includes(hint.book) ? hint.book : (books[0] ?? previous?.bookId ?? null);
    const book = bookId && investmentBook(bookId);
    const kind = incoming
      ? "deposit"
      : outgoing
        ? "withdrawal"
        : /打|汇|提|转|拿|进账|流出|流入|存|划|取/.test(flow)
          ? (hint.kind ?? null)
          : (previous?.kind ?? null);
    const day = recordDay(text, today, previous?.day ?? today, hint.date);
    const stated = statedCurrency(text);
    const currency = book ? book.currency : stated === "other" ? null : (stated ?? previous?.currency ?? null);
    const mismatch =
      stated === "other" ||
      (stated && currency !== stated) ||
      (hint.currency &&
        text.toUpperCase().includes(hint.currency.toUpperCase()) &&
        statedCurrency(hint.currency) === "other") ||
      (!figures.length && previous?.currency && currency !== previous.currency);
    const amount = figures.length
      ? literalAmount(figures[0])
      : /[零一二两三四五六七八九十] *(?:块|美|刀|元|人民币|$)/.test(money)
        ? ""
        : (previous?.amount ?? "");
    const proposed = String(hint.amount ?? "");
    const conflict =
      figures.length && amount && isSourceInvestmentRecordAmount(proposed, "deposit") && decimalCompare(amount, proposed);
    const unclear =
      multiple || figures.length > 1 || /[负亿%]|[点零一二三四五六七八九十]\d|\d[一二三四五六七八九百亿]/.test(money);
    const fields: FundingFields = {
      bookId: multiple ? null : bookId,
      kind: multiple ? null : kind,
      day,
      amount: unclear || mismatch || conflict ? "" : amount,
      currency: multiple ? null : currency,
      note: note?.trim() ?? previous?.note ?? "",
    };
    const issue = unclear
      ? "一次只记一笔，请核对并填写本笔金额。"
      : mismatch
        ? "币种与账本不符，请填写实际收付的" + (book ? " " + book.currency + " " : "") + "金额。"
        : !day
          ? "请核对实际出入金日期，不能晚于今天。"
          : conflict || (figures.length && !amount)
            ? "请核对原文，填写大于零的实际金额。"
            : undefined;
    return { state: "pending", fields, issue };
  }

  return {
    required,
    prepare,
    action: tool({
      description:
        "用户报告已发生的一笔外部入金或出金，或者要求填记账卡。只提取原文明确的字段，不猜测、不保存、不转账。查询、假设、买卖或划转不用此工具。",
      inputSchema: extraction,
      execute: async (input) => prepare(input),
    }),
  };
}
