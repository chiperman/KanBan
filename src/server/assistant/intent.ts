import { explicitSymbols } from "@/shared/assistant-input";
import type { FundingCard } from "@/shared/assistant";
import { journalIntent } from "./journal";
import { marketRequest } from "./market";
import { datesIn, statedPeriod } from "./query";
import type { ReferenceScope } from "./references";
import { rowKind } from "./records";

export function referenceIssue(scope: ReferenceScope, question: string, plan: ReturnType<typeof intentFor>, recording: boolean) {
  const individual = scope.holdings.length || scope.accounts.length;
  if (recording && scope.books.length > 1) return "一次只记一笔，请只引用一个账本。";
  if (individual && (plan === "performance" || plan === "trend"))
    return "区间收益、净流入和走势按账本核算。请用 @ 选择账本，或查询所选对象的当前持仓和浮动盈亏。";
  if (individual && (recording || plan === "records") &&
      !(scope.manual && !scope.holdings.length && rowKind(question) === "valuation"))
    return "出入金和整账估值请用 @ 选择账本。记录账户估值时，请选择一个 A 股手工账户。";
  if (scope.holdings.length > 1 && (plan === "scenario" || plan === "market"))
    return "价格试算和公开市场查询一次只支持一项，请保留一个持仓引用。";
  if (plan === "historicalHoldings" && scope.holdings.length && !scope.historicalAccounts)
    return "历史明细无法按当前持仓的身份准确匹配。请改用 @ 引用账户，或只选择一只证券。";
  return null;
}

// 先检查原问题，避免模型把“上个月买了什么”当成记账，或把个人持仓无意发送到报价服务。
export function intentFor(question: string, day: string, previous?: FundingCard) {
  const text = question.normalize("NFKC");
  const dates = datesIn(text, day);
  const period = statedPeriod(text, day).period;
  const intent = journalIntent(text, previous);
  if (intent) return "prepareRecord";
  if (/涨|跌|回撤/.test(text) && /\d\s*%/.test(text) && !/已经|涨跌幅/.test(text)) return "scenario";
  if (
    /^(?:(?:美股|A股|虚拟货币|所选账户)(?:账本)?\s*)?(?:帮我|请|给我|请帮我)?(?:记录|记入|记一下|记下|记一笔|补记|录入|登记).*(?:入金|出金|存入|转入|转出)/.test(text) &&
    !/查询|查看|有没有|多少|清单|明细|记录过/.test(text)
  )
    return null;
  if (/估值/.test(text) && /多少|看看|查|列出|哪天|历史|最近一次/.test(text) && !/对比|走势|曲线|图表/.test(text))
    return "records";
  if (
    /明细|流水|每笔|逐笔|哪些|哪几笔|记录|列出|清单|第\d+页|最近一笔|上一笔|上次|几笔/.test(text) &&
    /入金|出金|资金|流水|账本记录|投资记录|估值|账户余额|资产金额/.test(text) &&
    !/收益率|盈亏|赚了|收益对比/.test(text)
  )
    return "records";
  if (/有没有.*(?:入金|出金)|(?:有|查)(?:哪些|什么)?(?:出入金|入金|出金)(?:记录|明细|流水)/.test(text)) return "records";
  if (/对比|比较/.test(text) && /市值|占比|浮盈|浮亏|浮动盈亏/.test(text) &&
      !/趋势|走势|曲线|图表|收益率|回报率/.test(text) && !period) return "holdings";
  if (
    /趋势|走势图|曲线|画.{0,4}图|折线图|变化图|比较|对比|收益走势|资产走势|收益率走势/.test(text) &&
    /资产|市值|盈亏|回报|利润|收益|赚|亏|账本/.test(text) &&
    !/个股贡献/.test(text)
  )
    return "trend";
  if (
    (/历史|当时|那天|当日|月末|上月底|当年|曾经/.test(text) ||
      (period && period !== "all" && (!dates.length || dates[0] !== day))) &&
    /持仓|持有|仓位明细|多少股|有哪些股票|持了/.test(text) &&
    !/收益|赚|亏|买入|卖出|成交|涨跌/.test(text)
  )
    return "historicalHoldings";
  if (marketRequest(text).length) return "market";
  if (/集中度|配置比例|风险分布|风险敞口|仓位风险|资产配置/.test(text)) return "allocation";
  if (/浮动盈亏|浮盈|浮亏|持仓盈亏|持仓成本|平均成本/.test(text)) return "holdings";
  if (
    /赚了|亏了|亏损|盈亏|收益|回报率|净流入|净投入|净流出|入金|出金/.test(text) &&
    /我|最近|近\s*\d|今天|本月|今年|多少|账本|上月|上周|昨天|统计|查询|上个|季度?|本周|这周|赚|亏|[年月日]|\d{4}-|美股|A股|虚拟货币|所选账户/.test(text)
  )
    return "performance";
  if (/多少股|有多少|持有|持仓|总资产|仓位|市值/.test(text)) return "holdings";
  return null;
}

// 本项目的收益按整本账核算。单只历史收益不能从当前持仓、历史余额或两端市值差得出。
export function unsupportedQuestion(question: string, day: string) {
  const text = question.normalize("NFKC").split("备注", 1)[0];
  if (
    /买入|卖出|买卖|买的|卖的|购买了|买了|卖了|买进|卖掉|买过|卖过|股息|分红|派息|成交记录|交割单|交易记录|交易流水|证券交易|订单明细|成交明细|股利|红利到账|开仓|平仓|(?:买|卖)\s*(?:[A-Za-z.]+\s*)?\d+\s*股|交易明细|交易历史|历史成交|成交单|派发红利|成交历史|历次交易|\b(?:buy|sell|sold|bought|dividends?|trades?)\b/i.test(
      text,
    )
  )
    return "记账仅支持入金、出金和估值。助手不查询或记录买卖、分红。";
  if (/期初本金/.test(text) && /记|改|删|作废|设置|补|更正/.test(text)) return "期初本金请在收益页的「管理记录」里核对。";
  if (
    /个股贡献|哪只.*贡献|单只股票.*收益|个股盈亏|个股收益/.test(text) ||
    (explicitSymbols(text).length > 0 &&
      /贡献|赚了|亏了|盈亏|收益|回报/.test(text) &&
      !/浮盈|浮亏|持仓盈亏|浮动盈亏|每股收益|财报|涨.*%|跌.*%/.test(text) &&
      (statedPeriod(text, day).period || /贡献|回报率|收益率/.test(text)))
  )
    return "收益按账本核算。仅凭持仓和估值不能确认个股在这段时间的收益贡献。可以查历史持仓，或按账本看区间收益。";
  return null;
}
