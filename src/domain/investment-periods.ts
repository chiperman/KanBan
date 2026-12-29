import { indexScopeChanges, investmentGain, performanceBasis } from "./valuation-scope";
import { createDayLookup } from "./asset-history";
import { decimalAdd, decimalMultiply, decimalSubtract } from "./decimal";
import { createDailyCashflowTotals, modifiedDietzReturn } from "./investment-cashflows";
import { firstUnconvertedFundingDay, type analyzeInvestmentBook, type BookRecord } from "./investment-books";
import { createBookCarryLimit, isBookMemberOnDay, type BookMember } from "./source-investment-book";
import type { ReportingCurrency } from "./valuation";

type Ledger = ReturnType<typeof analyzeInvestmentBook>;
type ValuationMode = "observed" | "analysis";
type Endpoint = Pick<Ledger["points"][number], "day" | "total" | "netInvestment">;
type Conversion = (amount: string, from: string, day: string) => string | null;
type PeriodIssue = "unassigned" | "funding-rate" | "opening" | "before-opening" | "scope" | "erased" | "valuation";
export type Period = { start: string; end: string; includeStart: boolean; calendar?: boolean };

export function calendarPeriod(first: string, last: string): Period {
  return {start:offsetDay(first,-1),end:last,includeStart:false,calendar:true};
}

function periodLabelStart(period: Period) {
  return period.calendar ? offsetDay(period.start, 1) : period.start;
}

export function inPeriod(day: string, period: Period) {
  return (day > period.start || period.includeStart && day === period.start) && day <= period.end;
}

function sum(values: (string | null)[]) {
  return values.length && values.every(value => value !== null) ? decimalAdd(...values) : null;
}

export function offsetDay(day: string, offset: number) {
  return new Date(Date.parse(day) + offset * 86400000).toISOString().slice(0, 10);
}

// 将同一个前缀和用于日、月、年和走势图，避免每个格子重新遍历全部资金记录。
function indexFunding(records: BookRecord[], start: string) {
  const deposits = createDailyCashflowTotals(records.filter(row => row.kind === "deposit"), start, "opening");
  const withdrawals = createDailyCashflowTotals(records.filter(row => row.kind === "withdrawal"), start, "opening");
  return (period: Period) => {
    const before = period.includeStart ? offsetDay(period.start, -1) : period.start;
    const incoming = deposits(period.end, before);
    const outgoing = withdrawals(period.end, before);
    return {
      incoming: incoming.net, outgoing: outgoing.net,
      net: decimalAdd(incoming.net, outgoing.net),
      weighted: decimalAdd(incoming.weightedSum, outgoing.weightedSum),
    };
  };
}

function hasMemberInPeriod(members: BookMember[], period: Period) {
  if (!members.length) return false;
  const first = periodLabelStart(period);
  return members.some(member => {
    // 无起始日的来源覆盖全部历史。只检查交集的第一天，加入当天退出的范围为空。
    const day = member.fromDay && member.fromDay > first ? member.fromDay : first;
    return day <= period.end && isBookMemberOnDay(member, day);
  });
}

export function indexInvestmentBook(ledger: Ledger, unresolved: boolean) {
  const { records, opening, book } = ledger;
  const points = new Map(ledger.points.map(row => [row.day, row]));
  const pending = firstUnconvertedFundingDay(records, book.currency);
  const firstDay = [ledger.firstRecordDay, ledger.firstValuationDay].filter((day): day is string => !!day).sort()[0];
  const funding = indexFunding(records, ledger.firstTrendDay ?? "1970-01-01");
  const scope = indexScopeChanges(ledger.scopeChanges, opening?.day ?? "1970-01-01");
  const carryLimit = createBookCarryLimit(ledger.members, ledger.scopeChanges);
  const lastComplete = createDayLookup(ledger.points.filter(point => point.total !== null));
  const estimates = new Map<string, Endpoint>();
  function endpoint(day: string, mode: ValuationMode) {
    const actual = points.get(day);
    if (mode === "observed" || actual?.total != null || unresolved || !opening || day < opening.day ||
        (pending && day >= pending)) return actual;
    const cached = estimates.get(day);
    if (cached) return cached;
    const prior = lastComplete(day);
    if (prior?.total == null || prior.netInvestment == null) return actual;
    const until = carryLimit(prior.day);
    if (until && day >= until) return actual;
    // 只从真实整账估值向前推。估值当天的资金已在余额中，之后的净流入同时增加资产和本金。
    const { net } = funding({ start: prior.day, end: day, includeStart: false });
    const estimate = { day: prior.day, total: decimalAdd(prior.total, net),
      netInvestment: decimalAdd(prior.netInvestment, net) };
    estimates.set(day, estimate);
    return estimate;
  }
  function read(period: Period, mode: ValuationMode = "observed") {
    const { start, end, includeStart } = period;
    const enters = !!opening && (includeStart || !!period.calendar) && inPeriod(opening.day, period);
    const effective = enters ? opening.day : start;
    // 记账以来含首日资金，不能用已含入金的首日估值代替缺失的期初本金。
    const first = enters || includeStart ? undefined : endpoint(start, mode);
    const openingBalance = enters ? opening.amount : first?.total ?? null;
    const point = endpoint(end, mode);
    const openingCarriedFrom = first && first.day !== start ? first.day : undefined;
    const closingCarriedFrom = point && point.day !== end ? point.day : undefined;
    const total = point?.total ?? null;
    // 对比资格只取决于这一天的估值和已确认本金，不依赖区间第一天是否恰好有快照。
    const netInvestment = unresolved ? null : point?.netInvestment ?? null;
    const active = (!!firstDay && firstDay <= end) || hasMemberInPeriod(ledger.members, period);
    const flows = active && !unresolved && (!pending || pending > end) ? funding(period) : null;
    const ready = opening && (enters || (!includeStart && opening.day <= start));
    const adjustment = scope(end, includeStart ? offsetDay(start, -1) : start);
    const basis = flows && performanceBasis({ net: flows.net, weightedSum: flows.weighted }, adjustment);
    const profit = ready && basis && openingBalance !== null && (effective < end || enters)
      ? investmentGain(total, openingBalance, basis.net) : null;
    const span = end > effective ? String(Date.parse(end) - Date.parse(effective)) : null;
    const returnRatio = profit === null || openingBalance === null || !basis ? null :
      modifiedDietzReturn(openingBalance, profit, {
        span, ...basis, hasFlows: true,
      }, enters && effective === end);
    const erased = !adjustment && ledger.scopeChanges.some(row => row.reason === "removed" && row.erasedFrom &&
      ((row.erasedFrom <= end && end < row.day) || (!enters && row.erasedFrom <= start && start < row.day)));
    const issue: PeriodIssue | null = !active ? null : unresolved ? "unassigned" :
      pending && pending <= end ? "funding-rate" :
      !opening ? "opening" : !ready ? "before-opening" :
      erased ? "erased" : !adjustment ? "scope" : openingBalance === null || total === null ? "valuation" : null;
    return { book, active, issue, effective, openingBalance, openingCarriedFrom, closingCarriedFrom,
      total, netInvestment, profit, returnRatio, net: flows?.net ?? null,
      incoming: flows?.incoming ?? null, outgoing: flows?.outgoing ?? null, weighted: basis?.weightedSum ?? null, scope: adjustment?.net ?? null };
  }
  return { ledger, points, read };
}

type Index = ReturnType<typeof indexInvestmentBook>;
type NativePeriod = ReturnType<Index["read"]>;

function converted(row: NativePeriod, period: Period, unit: ReportingCurrency, convert: Conversion) {
  const from = row.book.currency;
  const currency = convert("1", from, period.end) === null ? from : unit;
  const money = (value: string | null) => value === null || currency === from ? value : convert(value, from, period.end);
  return { book: row.book, currency, active:row.active, issue:row.issue, effective: row.effective, openingBalance: money(row.openingBalance),
    openingCarriedFrom: row.openingCarriedFrom, closingCarriedFrom: row.closingCarriedFrom,
    total: money(row.total), netInvestment: money(row.netInvestment), profit: money(row.profit), returnRatio: row.returnRatio, net: money(row.net),
    incoming: money(row.incoming), outgoing: money(row.outgoing), weighted: money(row.weighted), scope: money(row.scope) };
}

// 期末汇率仅用于同口径折算，单账收益率用原币，多账按加权本金合算，不能平均收益率。
export function readInvestmentPeriod(indexes: Index[], period: Period, unit: ReportingCurrency, convert: Conversion,
  mode: ValuationMode = "observed") {
  const rows = indexes.map(index => converted(index.read(period, mode), period, unit, convert));
  // 空账本保留在明细供设置。只剔除从未开始的账本，有资金或有来源、缺估值的账本仍会阻止错误合计。
  const included = rows.filter(row => row.active);
  const single = included.length === 1 ? included[0] : undefined;
  const currency = single?.currency ?? unit;
  const missingFX = included.some(row => row.currency !== unit);
  function combine(field: "total" | "netInvestment" | "openingBalance" | "net" | "profit" | "incoming" | "outgoing" | "weighted" | "scope") {
    return single ? single[field] : missingFX ? null : sum(included.map(row => row[field]));
  }
  const profit = combine("profit");
  const openingBalance = combine("openingBalance");
  const net = combine("net");
  const weighted = combine("weighted");
  const scope = combine("scope");
  const start = included.map(row => row.effective).sort()[0] ?? period.start;
  // 自然期间用前一日收盘作为基准，期间内才开始记账时展示实际起算日。
  const displayStart = start > period.start ? start : periodLabelStart(period);
  const span = period.end > start ? String(Date.parse(period.end) - Date.parse(start)) : null;
  let returnRatio = single?.returnRatio ?? null;
  if (!single && openingBalance !== null && profit !== null && weighted !== null && net !== null && scope !== null) {
    // 晚于组合起点才设立的账本，其期初本金只按实际参与时长计权。
    const delay = included.map(row => decimalMultiply(row.openingBalance!, String(Date.parse(row.effective) - Date.parse(start))));
    returnRatio = modifiedDietzReturn(openingBalance, profit, {
      span, weightedSum: decimalSubtract(weighted, decimalAdd(...delay)), net: decimalAdd(net, scope), hasFlows: true,
    }, start === period.end && (period.includeStart || !!period.calendar));
  }
  return { period, displayStart, rows, currency, scope, profit, returnRatio, openingBalance, net, incoming: combine("incoming"),
    outgoing: combine("outgoing"), total: combine("total"), netInvestment: combine("netInvestment"), missingFX };
}

export type InvestmentPeriod = ReturnType<typeof readInvestmentPeriod>;
export type InvestmentIndex = ReturnType<typeof indexInvestmentBook>;
