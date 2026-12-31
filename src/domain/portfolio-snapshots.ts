import { compareObservationTimes, type DailyAssetTrendObservation } from "@/domain/asset-history";
import { decimalAdd, decimalCompare, decimalSubtract } from "@/domain/decimal";
import { bookScopeChangeDays, isBookMemberOnDay, type BookMember } from "@/domain/source-investment-book";
import type { BookPoint } from "@/domain/investment-books";
import type { AssetExchangeRate } from "@/domain/assets";
import { convertCurrencyAmount, type ReportingCurrency, type ValuationGroup } from "@/domain/valuation";

// 只传实际观测和对账需要的字段，不传备注、持仓和导入原件。
type AttributionLedger = {
  book: { name: string; currency: ReportingCurrency };
  members: BookMember[];
  scopeChanges?: { day: string; amount: string | null }[];
  points: Pick<BookPoint, "day" | "total" | "netInvestment">[];
};

function usable(row: DailyAssetTrendObservation, currency: ReportingCurrency) {
  return row.status !== "expired" && row.total[currency] != null && row.sources.length > 0 &&
    row.sources.every(source => source.complete && (source.status ?? "complete") === "complete" && source.total[currency] != null);
}

// 选中窗口第一条快照时，还需要每种计价货币的上一条完整记录。
export function snapshotWindowStart(observations: DailyAssetTrendObservation[], firstDay: string) {
  const prior = { USD: "", CNY: "", HKD: "" };
  for (const row of observations) {
    if (row.day >= firstDay) continue;
    for (const currency of ["USD", "CNY", "HKD"] as const) {
      if (row.day > prior[currency] && usable(row, currency)) prior[currency] = row.day;
    }
  }
  const since = Object.values(prior).filter(Boolean).sort()[0] ?? firstDay;
  return observations.some(row => row.day < since) ? since : undefined;
}

export const pendingSettlementSuffix = " · 待结算";

export function snapshotHistory(observations: DailyAssetTrendObservation[], ledgers: AttributionLedger[] = [], since?: string) {
  const rows = observations.filter(row => !since || row.day >= since).map(row => ({
    day: row.day,
    capturedAt: row.capturedAt,
    // 正式日结或历史校准后的金额不能再当作原采集时刻的盘中读数。
    ...(row.sources.some(source => source.marketClose === "official" || source.historyBasis) && { calibrated: true }),
    total: {
      USD: usable(row, "USD") ? row.total.USD : null,
      CNY: usable(row, "CNY") ? row.total.CNY : null,
      HKD: usable(row, "HKD") ? row.total.HKD : null,
    },
    // 历史明细展示所有报价，折算依赖同一货币对的首条报价。
    rates: (row.exchangeRates ?? []).map(({ baseCurrency, quoteCurrency, rate, source, observedAt }) =>
      [baseCurrency, quoteCurrency, rate, source, observedAt] as const),
    sources: row.sources.map(({ sourceId, label, total, marketClose }) => ({
      key: sourceId, label: marketClose === "pending" ? label + pendingSettlementSuffix : label, total,
    })),
  })).filter(row => row.total.USD != null || row.total.CNY != null || row.total.HKD != null)
    .sort((a, b) => a.day.localeCompare(b.day) || compareObservationTimes(a.capturedAt, b.capturedAt));
  return { rows, ledgers, since };
}

export type SnapshotHistory = ReturnType<typeof snapshotHistory>;
export type Snapshot = { day: string; amount: string; groups: ValuationGroup[]; rates: AssetExchangeRate[] };

export function availableSnapshots(history: SnapshotHistory, currency: ReportingCurrency) {
  const byDay = new Map<string, Snapshot>();
  for (const row of history.rows) {
    const amount = row.total[currency];
    if (amount == null) continue;
    const groups = row.sources.map(({ key, label, total }) => ({ key, label, amount: total[currency]! }));
    const rates = row.rates.map(([baseCurrency, quoteCurrency, rate, source, observedAt]) =>
      ({ baseCurrency, quoteCurrency, rate, source, observedAt }));
    byDay.set(row.day, { day: row.day, amount, groups, rates });
  }
  return [...byDay.values()];
}

export function changeBreakdown(start: Snapshot, end: Snapshot) {
  const prior = new Map(start.groups.map(row => [row.key, row.amount]));
  if (prior.size !== end.groups.length || end.groups.some(row => !prior.has(row.key))) return null;
  const change = decimalSubtract(end.amount, start.amount);
  const rows = end.groups.map(row => ({
    ...row, prior: prior.get(row.key)!, delta: decimalSubtract(row.amount, prior.get(row.key)!),
  })).sort((a,b) => decimalCompare(b.delta.replace(/^-/, ""), a.delta.replace(/^-/, "")));
  const remainder = decimalSubtract(change, decimalAdd("0", ...rows.map(row => row.delta)));
  return { change, rows, remainder };
}

// 以期末汇率折算账本净流入与本币盈亏，期初本金的折算差额单列。
export function explainChange(history: SnapshotHistory, start: Snapshot, end: Snapshot, currency: ReportingCurrency) {
  const result = changeBreakdown(start, end);
  if (!result) return null;
  const covered = new Set<string>();
  const effects = { 范围变更: "0", 投资盈亏: "0", 账本净流入: "0", 汇率影响: "0" };
  const details: { sourceIds: string[]; name: string; profit: string; scope: string; funding: string; fx: string }[] = [];
  for (const { book, members, points, scopeChanges } of history.ledgers) {
    if (members.some(member => !member.confirmed) ||
        bookScopeChangeDays(members).some(day => day > start.day && day <= end.day)) continue;
    const ids = members.filter(member => isBookMemberOnDay(member, end.day)).map(member => member.sourceId);
    if (!ids.length || ids.some(id => covered.has(id))) continue;
    const rows = result.rows.filter(row => ids.includes(row.key));
    if (rows.length !== ids.length) continue;
    const a = points.find(point => point.day === start.day);
    const b = points.find(point => point.day === end.day);
    if (a?.total == null || b?.total == null || a.netInvestment == null || b.netInvestment == null) continue;
    const convert = (value: string, snapshot: Snapshot) =>
      convertCurrencyAmount(value, book.currency, currency, snapshot.rates);
    const opening = convert(a.total, start);
    const closing = convert(b.total, end);
    const revalued = convert(a.total, end);
    const adjustments = scopeChanges?.filter(row => row.day > start.day && row.day <= end.day) ?? [];
    if (adjustments.some(row => row.amount === null)) continue;
    const scope = convert(decimalAdd("0", ...adjustments.map(row => row.amount!)), end);
    if (scope === null) continue;
    const funding = convert(decimalSubtract(b.netInvestment, a.netInvestment), end);
    if (opening == null || closing == null || revalued == null || funding == null) continue;
    const prior = decimalAdd(...rows.map(row => row.prior));
    const current = decimalAdd(...rows.map(row => row.amount));
    // 账本手工估值可能与来源实际余额不同，不把差异算作投资收益。
    if (decimalCompare(decimalSubtract(prior, opening).replace(/^-/, ""), "0.01") > 0 ||
        decimalCompare(decimalSubtract(current, closing).replace(/^-/, ""), "0.01") > 0) continue;
    const fx = book.currency === currency ? "0" : decimalSubtract(revalued, prior);
    const profit = decimalSubtract(decimalSubtract(decimalSubtract(current, prior), fx), decimalAdd(funding, scope));
    effects.范围变更 = decimalAdd(effects.范围变更, scope);
    effects.投资盈亏 = decimalAdd(effects.投资盈亏, profit);
    effects.账本净流入 = decimalAdd(effects.账本净流入, funding);
    effects.汇率影响 = decimalAdd(effects.汇率影响, fx);
    details.push({ sourceIds: ids, name: book.name, profit, scope, funding, fx });
    ids.forEach(id => covered.add(id));
  }
  const unknown = decimalSubtract(result.change, decimalAdd(...Object.values(effects)));
  const { 范围变更, ...regular } = effects;
  return {
    ...result,
    effects: decimalCompare(范围变更, "0") === 0 ? regular : effects,
    details,
    unknown,
    unmatched: result.rows.filter(row => !covered.has(row.key)),
  };
}

export type ChangeExplanation = ReturnType<typeof explainChange>;
