import type { ToolShortcut } from "./assistant";

export const datePattern =
  /(?:(\d{4})[年/-]|(去年|今年))?(\d{1,2})[月/-](\d{1,2})(?:日|号)?|今天|今日|今早|刚刚|昨天|昨日|昨晚|前天/g;

const aliases: Record<string, string> = {
  英伟达: "NVDA",
  微软: "MSFT",
  苹果: "AAPL",
  特斯拉: "TSLA",
  亚马逊: "AMZN",
  谷歌: "GOOGL",
  台积电: "TSM",
  腾讯: "700.HK",
  比特币: "BTC",
  以太坊: "ETH",
  以太币: "ETH",
};
const companyNames = new RegExp(Object.keys(aliases).join("|"), "g");
const englishNames: Record<string, string> = {
  APPLE: "AAPL", MICROSOFT: "MSFT", NVIDIA: "NVDA", TESLA: "TSLA", AMAZON: "AMZN",
  GOOGLE: "GOOGL", TENCENT: "700.HK", BITCOIN: "BTC", ETHEREUM: "ETH",
};
const knownCodes = new Set(Object.values(aliases));

export function equitySymbol(code: string) {
  const upper = code.trim().toUpperCase();
  if (/^\d{6}$/.test(upper)) return upper + (upper.startsWith("6") ? ".SH" : ".SZ");
  return /^[A-Z]{1,8}(?:[.-][A-Z])?$/.test(upper) ? upper + ".US" : upper;
}

function symbolKey(code: string) {
  return equitySymbol(code).replace(/^0+(?=\d+\.HK$)/, "");
}

export function sameSymbol(code: string, symbol: string) {
  return symbolKey(code) === symbolKey(symbol);
}

// 先把别名放回原句，再按出现顺序识别和去重，避免字典顺序决定比较对象。
export function explicitSymbols(text: string) {
  const normalized = text.normalize("NFKC")
    .replace(companyNames, name => " " + aliases[name] + " ")
    .replace(/#[a-f0-9]{12,64}/gi, "")
    .replace(/\d[\d,.]*\s*(?:美元|人民币|港币|元|股(?!票|价|息|份)|USD|HKD|CNY|[%％])/gi, " ")
    .replaceAll(datePattern, " ")
    .replace(/\b(?:us[- ]?stocks|a-shares|crypto|top\s*\d+)\b/gi, " ")
    .replace(/(?<![A-Za-z])A\s*股/gi, " ");
  const words = normalized.match(/(?<![A-Z0-9])(?:[A-Z]{1,9}(?:[.-][A-Z]{1,4})?|\d{1,6})(?:\.(?:US|HK|SH|SZ|SG))?(?![A-Z0-9])/gi) ?? [];
  const sentence = words.length > 2 && /[a-z]{2,}\s+[a-z]/.test(normalized) &&
    !/^(?:compare\s+)?[a-z.]+\s+(?:and|vs\.?)\s+[a-z.]+[?.! ]*$/i.test(normalized.trim());
  const symbols = new Map<string, string>();
  for (const word of words) {
    const upper = word.toUpperCase();
    const code = englishNames[upper] ?? upper;
    if (sentence && word !== upper && !knownCodes.has(code) && !word.includes(".")) continue;
    if (/^(?:AI|USD|CNY|RMB|HKD|EPS|PE|ETF|US|HK|Q[1-4]|P|K|VS|ROI|YTD|ALL|API|SDK|CLI|MACD|USDJPY|XIRR|IRR|Q|D|M|Y)$/.test(code)) continue;
    if (/^(?:AND|OR|VERSUS|COMPARE|WITH|SHOW|MY|HOLDINGS|SHARES|STOCKS|STOCK|WHAT|IS|THE|OF|FOR|IN|HOW|MUCH|PRICE|WEIGHT|VALUE|TOTAL|COST|RISK|NEWS|PLEASE|TOP|WHICH|HAS|MORE|HIGHER|LOWER)$/.test(code)) continue;
    if (/^\d+$/.test(code) && (code.length !== 6 || !/股|沪深|持仓|证券|代码/.test(text))) continue;
    const key = symbolKey(code);
    if (!symbols.has(key)) symbols.set(key, code);
  }
  return [...symbols.values()];
}

export function allHoldings(text: string) {
  return /(?:所有|全部|其他|其它|各个|全部的|所有的)(?:账户|账本|来源|持仓|资产)|整个组合|全仓|整体持仓|all\s+holdings/i.test(text);
}

// 显式试算只接受本条消息中的一个有方向的百分比。共用解析，输入框和执行器不猜缺失的字段。
export function scenarioChange(text: string) {
  const normalized = text.normalize("NFKC").replaceAll("−", "-");
  const match = normalized.match(/(上涨|下跌|回撤|上升|下降|涨|跌|[+-])(?:了|幅)?\s*(\d+(?:\.\d+)?)\s*(?:%|个百分点|个点)/);
  if (!match || (normalized.match(/%|个百分点|个点/g)?.length ?? 0) !== 1) return undefined;
  return Number(match[2]) * (/涨|上升|\+/.test(match[1]) ? 1 : -1);
}

export const scenarioLimits = { min: -100, max: 10000 };

export function scenarioIssue(change: number) {
  if (!Number.isFinite(change) || change < scenarioLimits.min || change > scenarioLimits.max)
    return "请把试算幅度控制在跌 " + -scenarioLimits.min + "% 到涨 " + scenarioLimits.max + "% 之间。";
}

export function skillInputIssue(skills: ToolShortcut[], text: string, holdings: number) {
  if (!skills.length) return;
  if (skills.length > 1 && skills.some(skill => skill.recordKind))
    return "记账一次只处理一笔，请单独发送。";
  const scenario = skills.some(skill => skill.needs === "scenario");
  if (scenario || skills.some(skill => skill.needs === "symbol")) {
    const codes = explicitSymbols(text);
    if (holdings > 1 || codes.length > 1) return "价格试算和市场查询一次只支持一项，请保留一个持仓。";
    const change = scenarioChange(text);
    if (!holdings && !codes.length)
      return { pick: "选择持仓", hint: scenario && change === undefined ? "或输入代码，再写涨跌幅" : "或输入代码" };
    if (scenario && change === undefined) return "输入一个涨跌幅，例如「下跌 10%」或「+5%」。";
    if (scenario && change !== undefined) return scenarioIssue(change);
  }
  if (skills.some(skill => skill.needs === "date") && !text.trim()) return "输入要查看的日期，例如「昨天」。";
}
