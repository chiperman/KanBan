import { offsetDay } from "@/domain/calendar-day";
import { decimalCompare } from "@/domain/decimal";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { isRecord, type RecordValue } from "@/shared/guards";
import type { DayContribution, StockHistory, StockPoint, StockTrade, TzzbBalance } from "@/shared/tzzb-assets";
import { amount, date, label, rows } from "./tzzb-values";

export type StockCall = { name: string; arguments: Record<string, string> };
type Check = (row: RecordValue) => boolean;
const firstDay = "2010-01-01";
const pageSize = 100;

function code(value: unknown, ids: Set<string>) {
  return typeof value === "string" && /^[a-zA-Z0-9._-]{1,32}$/.test(value) && !ids.has(value) ? value : null;
}

function positiveIndex(value: string | null) {
  return value !== null && decimalCompare(value, "0") > 0;
}

function readCurve(data: RecordValue, through: string, now: number, check: Check) {
  const series = rows(data.netValueTrend);
  if (!series) return null;
  const index = new Map<string, string | null>();
  for (const row of rows(data.shIndexTrend) ?? []) {
    if (!isRecord(row) || !check(row)) continue;
    const day = date(row.time, now)?.slice(0, 10);
    if (day) index.set(day, index.has(day) ? null : amount(row.hs300));
  }
  const days = new Map<string, StockPoint>();
  for (const row of series) {
    if (!isRecord(row) || !check(row)) return null;
    const day = date(row.time, now)?.slice(0, 10);
    if (!day || days.has(day)) return null;
    if (day < firstDay || day > through) continue;
    const total = amount(row.totalAsset);
    const profit = amount(row.dailyProfitLoss);
    if (total === null && profit === null) return null;
    days.set(day, { day, total, profit, netValue: amount(row.netValueIndex), hs300: index.get(day) ?? null });
  }
  const points = [...days.values()].sort((a, b) => a.day.localeCompare(b.day));
  // The provider may prepend a zero reference immediately before its first valuation.
  const first = points[0];
  if (points.length > 1 && first.total !== null && decimalCompare(first.total, "0") === 0 &&
      (first.profit === null || decimalCompare(first.profit, "0") === 0) &&
      points[1].total !== null && decimalCompare(points[1].total, "0") !== 0) first.reference = true;
  return points;
}

function trade(row: RecordValue, ids: Set<string>, now: number): StockTrade | null {
  const day = date(row.entryDate, now)?.slice(0, 10);
  const operation = label(row.opName, ids);
  if (!day || !operation || [row.entryMoney, row.entryCount, row.entryPrice, row.feeTotal]
    .every(value => amount(value) === null)) return null;
  return {
    day, operation, code: code(row.stockCode, ids), name: label(row.stockName, ids),
    price: amount(row.entryPrice), quantity: amount(row.entryCount), amount: amount(row.entryMoney),
    commission: amount(row.commission), transferFee: amount(row.transferFee), fee: amount(row.feeTotal),
  };
}

export function* stockQueries(names: string[], selector: Record<string, string>, ids: Set<string>,
  previous: StockHistory | undefined, now: number, check: Check, { currency, uploaded }: TzzbBalance): Generator<StockCall, StockHistory, unknown> {
  const endDate = shanghaiDay(new Date(now));
  const history: StockHistory = { ...previous, curveIssue: "unavailable", tradeIssue: "unavailable" };
  // Read the net-value series on a single basis. Never splice differently rebased windows.
  if (names.includes("queryPnlSummary")) {
    const response = yield { name: "queryPnlSummary", arguments: {
      ...selector, fundId: "", custId: "", startDate: firstDay, endDate,
    } };
    const curve = isRecord(response) && check(response) ? readCurve(response, endDate, now, check) : null;
    if (!curve) history.curveIssue = "failed";
    else {
      const dates = new Map(curve.map(point => [point.day, point]));
      if (previous?.curve?.some(old => {
        const next = dates.get(old.day);
        if (!next) return !old.reference;
        return (old.total !== null && next.total === null) || (old.profit !== null && next.profit === null) ||
          (positiveIndex(old.netValue) && !positiveIndex(next.netValue)) ||
          (positiveIndex(old.hs300) && !positiveIndex(next.hs300));
      })) history.curveIssue = "incomplete";
      else {
        history.curve = curve;
        history.curveCurrency = currency;
        delete history.curveIssue;
      }
    }
  }
  if (!names.includes("queryMoneyHistory")) return history;
  // Replace the overlapping window atomically. Two identical trades can be legitimate.
  const prior = previous?.trades ?? [];
  const through = previous?.tradesThrough;
  const startDate = previous?.tradeCurrency === currency && prior.length && through && through <= endDate && through >= offsetDay(firstDay, 7)
    ? offsetDay(through, -7) : firstDay;
  const incoming: StockTrade[] = [];
  let pages = 1;
  history.tradeIssue = "incomplete";
  for (let page = 1; page <= pages; page++) {
    const response = yield { name: "queryMoneyHistory", arguments: {
      ...selector, startDate, endDate, page: String(page), count: String(pageSize),
    } };
    if (!isRecord(response) || !check(response)) { history.tradeIssue = "failed"; return history; }
    const list = rows(response.list);
    const max = Number(response.maxPage);
    if (!list || !/^\d+$/.test(String(response.maxPage)) || max > 100 || list.length > pageSize) return history;
    const reported = String(response.page);
    if (page === 1 && !list.length && max === 0 && reported === "0") break;
    if (reported !== String(page) || (page > 1 && pages !== max)) return history;
    if (page === 1 && !list.length && max <= 1) break;
    if (!list.length || max < page) return history;
    pages = max;
    for (const row of list) {
      const item = isRecord(row) && check(row) ? trade(row, ids, now) : null;
      if (!item || item.day < startDate || item.day > endDate) return history;
      incoming.push(item);
    }
  }
  // Without transaction IDs a shortened overlap cannot be distinguished from a truncated page.
  const counts = new Map<string, number>();
  for (const item of incoming) counts.set(item.day, (counts.get(item.day) ?? 0) + 1);
  for (const item of prior) {
    if (item.day < startDate) continue;
    const count = counts.get(item.day);
    if (!count) return history;
    counts.set(item.day, count - 1);
  }
  history.tradeCurrency = currency;
  history.trades = [...incoming, ...prior.filter(item => item.day < startDate)].sort((a, b) => b.day.localeCompare(a.day));
  // A KanBan read can be newer than the broker upload. Do not advance beyond that upload.
  history.tradesThrough = uploaded && uploaded >= firstDay ? uploaded.slice(0, 10) : endDate;
  delete history.tradeIssue;
  return history;
}

export function contributions(data: unknown, ids: Set<string>, check: Check, day: string): DayContribution[] | null {
  const valid = (row: RecordValue) => check(row) && (row.date == null || date(row.date, Date.now())?.slice(0, 10) === day);
  if (!isRecord(data) || !valid(data)) return null;
  const items = rows(data.profitlossCode);
  if (!items) return null;
  const result: DayContribution[] = [];
  for (const row of items) {
    if (!isRecord(row) || !valid(row)) return null;
    const symbol = code(row.stockCode ?? row.stock_code ?? row.code ?? row["证券代码"], ids);
    const name = label(row.stockName ?? row.stock_name ?? row.name ?? row["证券名称"], ids);
    const profit = amount(row.profitloss ?? row.dailyProfitLoss ?? row.profitLoss ?? row.profit_loss ??
      row.profit ?? row["当日盈亏"]);
    if ((!symbol && !name) || profit === null) return null;
    result.push({ code: symbol, name, profit });
  }
  return result;
}
