import { offsetDay } from "@/domain/calendar-day";
import { INVESTMENT_BOOKS } from "@/domain/investment-books";
import type { AssistantState, QueryKind, Selection } from "@/shared/assistant";

export const kinds = {
  overview: "资产总览", holdings: "持仓", performance: "收益", trend: "资产走势", scenario: "持仓试算",
};
export const books = INVESTMENT_BOOKS.map(({ id, name }) => ({ value: id, label: name }));
export const currencies = (["USD", "CNY", "HKD"] as const).map(value => ({ value, label: value }));
export type Query = { kind: QueryKind; selection: Selection };
export type Accounts = AssistantState["accounts"];

export function describe({ kind, selection }: Query, accounts: Accounts) {
  const { start, end, scope, trial, currency } = selection;
  const label = scope.kind === "all" ? kind === "performance" ? "全部账本" : "全部账户" :
    scope.kind === "book" ? books.find(b => b.value === scope.id)?.label :
      scope.ids.map(id => accounts.find(a => a.id === id)?.name ?? "不可用账户").join("、");
  return [kinds[kind], label, start === end ? end : start + " 至 " + end, currency,
    trial && trial.symbol + " " + trial.changePercent + "%"].filter(Boolean).join(" · ");
}

export function changeKind(query: Query, kind: QueryKind, today: string): Query {
  const historical = kind === "performance" || kind === "trend";
  const selection = { ...query.selection };
  if (!historical) selection.start = selection.end = today;
  selection.trial = kind === "scenario" ? selection.trial ?? { symbol: "", changePercent: 0 } : null;
  return { kind, selection };
}

export function issue({ kind, selection: s }: Query, state: AssistantState) {
  if (!s.start || !s.end || s.start > s.end || s.end > state.today) return "请核对上海日期范围";
  if (s.scope.kind === "accounts" && (!s.scope.ids.length || s.scope.ids.some(id =>
    !state.accounts.some(a => a.id === id)))) return "请重新选择可用账户";
  if (kind === "trend" && s.scope.kind !== "all") return "资产走势仅支持全部账户，请核对范围";
  if (kind === "performance" && s.scope.kind === "accounts") return "收益按账本计算，请选择账本";
  if (kind !== "performance" && s.scope.kind === "book") return "请明确选择账户范围";
  if (kind !== "performance" && kind !== "trend" && (s.start !== state.today || s.end !== state.today))
    return "当前查询只支持今日快照，请重新选择动作";
  if (kind === "scenario" && (!s.trial?.symbol.trim() || !Number.isFinite(s.trial.changePercent) ||
      s.trial.changePercent < -100 || Number(s.trial.changePercent.toFixed(4)) !== s.trial.changePercent))
    return "请核对证券代码与涨跌幅，最低 −100%，最多四位小数";
}

// 仅在明确点击预填时解析，不提交请求或选择模型。
export function suggest(question: string, current: Query, state: AssistantState): Query {
  const move = question.match(/(下跌|上涨|跌|涨|[+−-])\s*(\d+(?:\.\d+)?)\s*[%％]/);
  const kind = move || /试算/.test(question) ? "scenario" :
    /收益|盈亏|赚|亏/.test(question) ? "performance" : /走势|趋势/.test(question) ? "trend" :
    /持仓|持有/.test(question) ? "holdings" : /总资产|总额/.test(question) ? "overview" : current.kind;
  const next = changeKind(current, kind, state.today);
  const s = next.selection;
  if (/人民币|CNY/i.test(question)) s.currency = "CNY";
  else if (/港币|港元|HKD/i.test(question)) s.currency = "HKD";
  else if (/美元|USD/i.test(question)) s.currency = "USD";
  // 先取完整长名称并消耗对应文字，避免“长桥美股”同时选中“长桥”。
  let remaining = question;
  const names = new Set<string>();
  for (const { name } of [...state.accounts].sort((a, b) => b.name.length - a.name.length)) {
    if (!name || !remaining.includes(name)) continue;
    names.add(name);
    remaining = remaining.replaceAll(name, "\u0000");
  }
  const matching = state.accounts.filter(a => names.has(a.name));
  const unresolved = /账户|帐户/.test(remaining.replace(/(?:全部|所有|\u0000)\s*(?:账户|帐户)/g, ""));
  const book = books.find(b => question.includes(b.label));
  // 有账户指向时，不用账本或原先的全部范围代替。重名及未匹配的账户需手动核对。
  if (matching.length || unresolved) {
    const ambiguous = names.size !== matching.length;
    s.scope = { kind: "accounts", ids: unresolved || ambiguous ? [] : matching.map(a => a.id) };
  } else if (kind === "performance" && book) s.scope = { kind: "book", id: book.value };
  if (kind === "performance" || kind === "trend") {
    const days = question.match(/近\s*(\d{1,4})\s*天/);
    const dates = question.match(/\d{4}-\d{2}-\d{2}/g);
    if (dates) { s.start = dates[0]; s.end = dates[1] ?? dates[0]; }
    else if (days || /本月|今天/.test(question)) {
      s.end = state.today;
      s.start = days ? offsetDay(s.end, 1 - Number(days[1])) : /本月/.test(question) ? s.end.slice(0, 8) + "01" : s.end;
    }
  }
  if (s.trial) {
    const symbol = question.toUpperCase().match(/\b(?!USD\b|CNY\b|HKD\b)[A-Z][A-Z0-9.]*(?:-[A-Z]+)?\b/);
    if (symbol) s.trial = { ...s.trial, symbol: symbol[0] };
    if (move) s.trial = { ...s.trial, changePercent: Number(move[2]) * (/[跌−-]/.test(move[1]) ? -1 : 1) };
  }
  return next;
}
