import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { createHash } from "node:crypto";
import { isCalendarDay, isRecord, isIsoInstant } from "@/shared/guards";
import { offsetDay } from "@/domain/calendar-day";
import { amount, verifiedClose, type Evidence, type MarketCloseResult } from "../../sdk/longbridge-market-close";
import { decimalCompare } from "@/domain/decimal";
import { localSettlementDay, marketClose, SETTLEMENT_MARKET_DETAILS } from "@/domain/formal-settlement-schedule";
import type { MarketTradingDays } from "@/domain/formal-settlements";

const run = promisify(execFile);
const zone = SETTLEMENT_MARKET_DETAILS.US.timeZone;
type Read = (args: string[]) => Promise<unknown>;

class ReadUnavailable extends Error {}

function cliReader(signal: AbortSignal): Read {
  let lastRequest = 0;
  return async args => {
    // CLI 共用账户限流。失败时丢弃含命令参数、文件键或原始响应的异常。
    const wait = lastRequest + 1000 - Date.now();
    if (wait > 0) await delay(wait, undefined, { signal });
    lastRequest = Date.now();
    try {
      const { stdout } = await run(process.env.LONGBRIDGE_SERVE_BIN ?? "longbridge", [...args, "--format", "json"],
        { timeout: 12_000, maxBuffer: 4 * 1024 * 1024, signal });
      return JSON.parse(stdout);
    } catch {
      signal.throwIfAborted();
      throw new ReadUnavailable();
    }
  };
}

function rows(data: unknown) {
  if (!Array.isArray(data) || !data.every(isRecord)) throw new Error("日结字段不完整");
  return data;
}
function date(value: unknown) {
  const day = typeof value === "string" ? value.replaceAll(".", "-").replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3") : "";
  if (!isCalendarDay(day)) throw new Error("结单日期无效");
  return day;
}
function calendar(value: unknown, start: string, end: string): MarketTradingDays {
  if (!isRecord(value)) throw new Error("交易日历不可用");
  const days = (list: unknown) => {
    if (!Array.isArray(list) || !list.every(d => isCalendarDay(d) && d >= start && d <= end)) throw new Error("交易日历不完整");
    return list as string[];
  };
  const tradingDays = days(value.trading_days), halfTradingDays = days(value.half_trading_days);
  if (!tradingDays.length || new Set([...tradingDays, ...halfTradingDays]).size !== tradingDays.length + halfTradingDays.length)
    throw new Error("交易日历无法核对");
  return { tradingDays, halfTradingDays };
}

/** 仅以整户结单净值计价。成交日和常规时段日线只用于核对归属，交收、持仓和资金均不再加总。 */
async function statement(data: unknown, issued: string, day: string, read: Read): Promise<Evidence> {
  if (!isRecord(data)) throw new Error("结单不可用");
  const assets = rows(data.asset);
  const rates = rows(data.account_balances).filter(r => r.currency === "USD" && r.standard_currency === "HKD");
  if (assets.length !== 1 || assets[0].currency !== "HKD" || rates.length !== 1) throw new Error("账户币种无法核对");
  const asset = assets[0];
  const trades = [...rows(data.stock_trades ?? []), ...rows(data.option_trades ?? [])].filter(t => t.market === "US");
  if (trades.some(t => date(t.trade_date) !== day)) throw new Error("成交日期冲突");
  const proof: Evidence = {
    issued, digest: createHash("sha256").update(JSON.stringify(data)).digest("hex"),
    hkd: amount(asset.total), cash: amount(asset.ledger_amount), marketValue: amount(asset.market_value),
    usdHkd: amount(rates[0].rate), settlementDays: [...new Set(trades.map(t => date(t.settle_date)))].sort(),
  };
  if (trades.length) proof.tradeDay = day;
  else {
    const stock = rows(data.equity_holdings).find(r => r.market === "US" && r.equity_type === "ST" && r.currency === "USD" &&
      typeof r.code === "string" && /^[A-Z0-9.-]{1,20}$/.test(r.code) && decimalCompare(amount(r.ledger_quantity), "0") !== 0);
    if (!stock) throw new Error("无可核对的美股收盘价");
    const symbol = String(stock.code).replace(/\.US$/, "") + ".US";
    const close = amount(stock.close_price);
    const candles = rows(await read(["kline", "history", symbol, "--period", "day", "--adjust", "none",
      "--session", "intraday", "--start", offsetDay(day, -7), "--end", day]));
    const matches = candles.filter(r => decimalCompare(amount(r.close), close) === 0);
    const time = matches[0]?.time;
    if (candles.length < 2 || matches.length !== 1 || !isIsoInstant(time) || localSettlementDay(new Date(time), zone) !== day)
      throw new Error("无法唯一核对收盘日");
    proof.price = { symbol, close, day };
  }
  return proof;
}

export async function readMarketCloses(days: string[], signal: AbortSignal, now = new Date().toISOString(),
  read: Read = cliReader(signal)): Promise<MarketCloseResult[]> {
  const sorted = [...days].sort();
  if (!isIsoInstant(now) || !days.length || days.length > 7 || !days.every(isCalendarDay) || sorted.at(-1)! > offsetDay(sorted[0], 6))
    throw new Error("日结查询范围无效");
  const start = offsetDay(sorted[0], -7), end = offsetDay(sorted.at(-1)!, 8);
  const getCalendar = async (market: string) => calendar(await read(["trading", "days", market, "--start", start, "--end", end]), start, end);
  const us = await getCalendar("US");
  const sessions = (c: MarketTradingDays) => [...c.tradingDays, ...c.halfTradingDays].sort();
  const usDays = sessions(us);
  const results = sorted.map((day): MarketCloseResult => {
    if (!usDays.includes(day)) return { day, session: "holiday" };
    const row: MarketCloseResult = { day, session: us.halfTradingDays.includes(day) ? "half" : "regular" };
    if (marketClose(day, "US", us).getTime() > Date.parse(now)) row.gap = "open";
    return row;
  });
  const closed = results.filter(row => row.session !== "holiday" && !row.gap);
  if (!closed.length) return results;

  // 香港休市可能使多场美股落在同一张单上。不能用后一场的净值回填前一场。
  const hkDays = sessions(await getCalendar("HK"));
  const today = localSettlementDay(new Date(now), SETTLEMENT_MARKET_DETAILS.HK.timeZone);
  const candidates = closed.flatMap(row => {
    const nextSession = usDays.find(d => d > row.day);
    const dates = hkDays.filter(d => d > row.day && (!nextSession || d <= nextSession));
    if (dates.length && dates[0] <= today) return [{ row, dates }];
    row.gap = nextSession && !dates.length ? "unverified" : "missing";
    return [];
  });
  if (!candidates.length) return results;
  const files = rows(await read(["statement", "list", "--type", "daily", "--start-date", candidates[0].row.day, "--limit", "24"]));
  let unavailable = false;
  for (const { row, dates } of candidates) {
    signal.throwIfAborted();
    const { day } = row;
    const issued = dates.find(d => d <= today && files.some(f => date(f.date) === d));
    if (!issued) { row.gap = "missing"; continue; }
    const matches = files.filter(f => date(f.date) === issued);
    const file = matches[0];
    if (matches.length !== 1 || file.format !== "json" || typeof file.file_key !== "string" || !file.file_key ||
        /\.pdf$/i.test(file.file_key)) { row.gap = "unsupported"; continue; }
    if (unavailable) { row.gap = "unavailable"; continue; }
    try {
      const data = await read(["statement", "export", "--file-key", file.file_key]);
      const evidence = await statement(data, issued, day, read);
      verifiedClose({ ...row, evidence }, now);
      row.evidence = evidence;
    } catch (error) {
      signal.throwIfAborted();
      unavailable = error instanceof ReadUnavailable;
      row.gap = unavailable ? "unavailable" : "unverified";
    }
  }
  return results;
}
