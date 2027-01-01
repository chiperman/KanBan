import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { decimalAdd, decimalCompare } from "@/domain/decimal";
import { amount, date, label, rows } from "./tzzb-values";
import { stockQueries, contributions, type StockCall } from "./tzzb-history";
import { isRecord, type RecordValue } from "@/shared/guards";
import { rejection, type StoredAssets, type TzzbAccount, type TzzbAssets, type TzzbBalance, type TzzbHolding } from "@/shared/tzzb-assets";

const listing = "promptAccountSelection";
const stocks = "queryStockPosition";
const funds = "queryFundAccount";
// A cust_id may also occur in fund_id. Keep the more specific selector.
const groups = [
  ["cust_id", "custId", "爱基金", funds],
  ["fund_id", "fundId", "基金账本", funds],
  ["fund_key", "fundKey", "普通股票", stocks],
  ["rzrq_fund_key", "rzrqFundKey", "融资融券", stocks],
  ["manual_id", "manualId", "手工股票", stocks],
] as const;
type Group = typeof groups[number];
type Target = { group: Group; id: string; row: RecordValue; directory: RecordValue[]; identity: string; index?: number; alias?: string; blocked?: TzzbAccount["issue"] };
type StoredAccount = StoredAssets["accounts"][number];

function identifier(value: unknown) {
  if (typeof value !== "string" && !Number.isSafeInteger(value)) return null;
  const id = String(value).trim();
  return id && id !== "0" && id.length <= 512 && !/[\p{C}\s,;|]/u.test(id) ? id : null;
}

// The same account can be described in the directory, the response and
// its nested account. Compare normalized declarations before choosing a unit.
function declarations(rows: RecordValue[], fields: string[]) {
  const values = new Set<string>();
  for (const row of rows) {
    for (const field of fields) {
      const value = row[field];
      if (value == null || value === "") continue;
      values.add(typeof value === "string" ? value.toUpperCase() : "?");
    }
  }
  return [...values].sort();
}

function currencyCode(unit: string) {
  return unit === "RMB" || unit === "人民币" ? "CNY" : unit;
}

function pricing(rows: RecordValue[]) {
  const units = [...new Set(declarations(rows, ["currency", "currencyCode"])
    .map(currencyCode))].sort();
  const markets = declarations(rows, ["market", "marketCode", "exchange", "stockMarket", "marketType"]);
  const currency = units.length === 1 && /^[A-Z]{3}$/.test(units[0]) ? units[0] : null;
  return { currency, units, markets };
}

function accountRows(row: RecordValue) {
  return isRecord(row.account) ? [row, row.account] : [row];
}

// CNY is the KanBan default for TZZB, not a currency supplied by MCP.
// Check all declarations before applying it, including fund directory aliases.
function allowsCny(info: ReturnType<typeof pricing>, markets: string[]) {
  return info.units.every(unit => unit === "CNY") && info.markets.every(market => markets.includes(market));
}

const mainland = ["A股", "沪深京A股", "CN", "沪深京"];
const huShen = [...mainland, "沪深", "沪深A股"];
const shanghai = [...huShen, "SH", "SSE", "XSHG", "沪A", "上交所"];
const shenzhen = [...huShen, "SZ", "SZSE", "XSHE", "深A", "深交所"];
const beijing = [...mainland, "BJ", "BSE", "北交所"];

const domestic = [shanghai, shenzhen, beijing];

// Follow the TZZB client's six-digit mainland stock convention. Apply the
// source default across product types, excluding B shares and checking
// known listing venues against any declared market.
function stockMarkets(code: string) {
  if (/^(?:200|900)/.test(code) || code === "159900" || code === "180000") return null;
  if (/^(?:5|60|68)/.test(code)) return [shanghai];
  if (/^(?:00|1[5-8]|30)/.test(code)) return [shenzhen];
  if (code.startsWith("920")) return [beijing];
  return domestic;
}

function holdingCode(row: RecordValue, fund: boolean) {
  return fund ? row.fundcode ?? row.fundCode ?? row.code ?? row.symbol : row.stockCode;
}

// Fund ledger codes do not encode the stock exchange. Never treat a fund
// catalogue number as a stock code, or a ticker as proof of domestic pricing.
function defaultCurrency(account: ReturnType<typeof pricing>, source: unknown[] | null, fund: boolean, ids: Set<string>) {
  if (!source) return null;
  const venues = domestic.filter(market => allowsCny(account, market));
  if (!venues.length) return null;
  if (!source.length && !account.markets.length) return null;
  for (const row of source) {
    if (!isRecord(row)) return null;
    const code = holdingCode(row, fund);
    if (typeof code !== "string" || ids.has(code) || !/^\d{6}$/.test(code) || code === "000000") return null;
    // Each row must have a possible venue in common with the account.
    // Different rows can still trade on different mainland exchanges.
    const markets = fund ? domestic : stockMarkets(code);
    const position = pricing(accountRows(row));
    if (!markets?.some(market => venues.includes(market) && allowsCny(position, market))) return null;
  }
  return "CNY";
}

function readBalance(target: Target, data: RecordValue, now: number, confirmed: boolean, ids: Set<string>): TzzbBalance | "mismatch" | "conflict" | null {
  const fund = target.group[3] === funds;
  const summary = fund ? data.account : data;
  if (!isRecord(summary)) return null;
  const account = pricing([...target.directory, ...accountRows(data)]);
  if (account.units.length > 1) return "conflict";
  const raw = fund ? data.funds : data.holdings;
  const source = rows(raw);
  const defaultUnit = defaultCurrency(account, source, fund, ids);
  const unit = account.currency ?? defaultUnit;
  const holdings = new Map<string, TzzbHolding>();
  const duplicates = new Set<string>();
  const unknownUnits = new Set<string>();
  const market = amount(summary.totalMarketValue);
  let partial = (raw !== undefined && !source) ||
    (!source?.length && market !== null && decimalCompare(market, "0") !== 0);
  for (const row of source ?? []) {
    if (!isRecord(row)) { partial = true; continue; }
    if (match(target, row) === "mismatch") return "mismatch";
    const code = holdingCode(row, fund);
    if (typeof code !== "string" || ids.has(code) || !/^[a-zA-Z0-9._-]{1,32}$/.test(code)) { partial = true; continue; }
    const position = pricing([row]);
    if (position.units.length > 1) return "conflict";
    const explicit = position.currency;
    const unit = explicit ?? defaultUnit;
    if (!unit) {
      partial = true;
      unknownUnits.add(code);
    }
    const key = JSON.stringify([code, unit]);
    if (holdings.has(key) || duplicates.has(key)) {
      partial = true;
      holdings.delete(key);
      duplicates.add(key);
      continue;
    }
    const quantity = amount(fund ? row.fundcount ?? row.holdShare ?? row.share ?? row.holdQuantity : row.holdQuantity);
    const value = amount(fund ? row.fundvalue ?? row.marketValue ?? row.value : row.marketValue);
    if (quantity === null || value === null) partial = true;
    holdings.set(key, {
      code, name: label(fund ? row.fundname ?? row.fundName ?? row.name : row.stockName, ids),
      ...(!fund && {
        cost: amount(row.costPrice), profit: amount(row.holdProfit), days: amount(row.holdDays),
        weekProfit: amount(row.weekProfit), monthProfit: amount(row.monthProfit), yearProfit: amount(row.yearProfit),
      }),
      quantity, value, price: amount(row.currentPrice), currency: unit, defaulted: !explicit && !!defaultUnit,
      date: date(row.date ?? row.transDate, now),
    });
  }
  // A unitless row cannot prove that a second occurrence of its code is
  // a separate instrument. Discard the ambiguous rows in either order.
  const ambiguous = new Set<string>();
  for (const row of holdings.values()) {
    if (row.currency && unknownUnits.has(row.code)) ambiguous.add(row.code);
  }
  const details = source ? [...holdings.values()].filter(row => !ambiguous.has(row.code)) : null;
  if (unit && market !== null && details && details.every(h => h.currency === unit && h.value !== null)) {
    const sum = details.reduce((total, h) => decimalAdd(total, h.value!), "0");
    if (decimalCompare(market, sum) !== 0) partial = true;
  }
  return {
    confirmed, readAt: now, uploaded: date(target.row.lastSyncTime, now),
    date: date(summary.transDate ?? summary.date, now),
    currency: unit, defaulted: !account.currency && !!defaultUnit,
    total: amount(summary.totalAsset), cash: amount(summary.cashBalance),
    available: amount(summary.availableFunds), market,
    liability: amount(summary.totalLiability), holdings: details, partial,
  };
}

function match(target: Target, data: RecordValue) {
  const nested = data.account;
  if (isRecord(nested) && ((nested.id != null && identifier(nested.id) !== target.id) ||
      (nested.param != null && nested.param !== target.group[1]))) return "mismatch";
  let confirmed = false;
  for (const row of accountRows(data)) {
    for (const [field, param] of groups) {
      for (const selector of [field, param]) {
        const value = row[selector];
        if (value == null || value === "") continue;
        if (param !== target.group[1] || identifier(value) !== target.id) return "mismatch";
        confirmed = true;
      }
    }
  }
  return confirmed ? "confirmed" : "scoped";
}

// Compare every replacement against the snapshot it would displace,
// including a fund_id superseded by a confirmed alias in this directory.
function regression(prior: TzzbBalance, next: TzzbBalance): "older" | "incomplete" | null {
  if ((next.date && prior.date && next.date < prior.date) ||
      (next.uploaded && prior.uploaded && next.uploaded < prior.uploaded)) return "older";
  if (next.defaulted && prior.currency && currencyCode(prior.currency) !== next.currency) return "incomplete";
  if ((prior.date && !next.date) || (prior.uploaded && !next.uploaded) ||
      (prior.currency && !next.currency) || (prior.confirmed && !next.confirmed) ||
      (prior.holdings && (!next.holdings || (next.partial && !prior.partial)))) return "incomplete";
  const previousRows = new Map<string, TzzbHolding>();
  for (const row of prior.holdings ?? []) {
    const key = row.code + "/" + (row.currency && currencyCode(row.currency));
    const old = previousRows.get(key);
    if (!old || (row.date && (!old.date || old.date < row.date))) previousRows.set(key, row);
  }
  // An old unitless row is a date constraint on every candidate with that
  // code. Track coverage separately so row order never consumes evidence.
  const matched = new Set<TzzbHolding>();
  const knownCodes = new Set(prior.holdings?.filter(row => row.currency).map(row => row.code));
  const foreignCodes = new Set(prior.holdings?.filter(row => row.currency && currencyCode(row.currency) !== "CNY").map(row => row.code));
  for (const row of next.holdings ?? []) {
    if (row.defaulted && foreignCodes.has(row.code)) return "incomplete";
    if (!row.currency && knownCodes.has(row.code)) return "incomplete";
    for (const unit of new Set([row.currency, null])) {
      const old = previousRows.get(row.code + "/" + unit);
      if (!old) continue;
      if (old.date && !row.date) return "incomplete";
      if (old.date && row.date && row.date < old.date) return "older";
      matched.add(old);
    }
  }
  return next.partial && matched.size < previousRows.size ? "incomplete" : null;
}

export class TzzbRead {
  private targets: Target[] = [];
  private issue: TzzbAssets["issue"] = null;
  private round = 0;
  private scopes: string[] = [];
  private ids = new Set<string>();

  private history?: Generator<StockCall, void, unknown>;
  private selected?: Target;
  private complete = false;
  private snapshot?: StoredAssets;
  get assets() { return this.complete ? this.snapshot : undefined; }
  detail?: ReturnType<typeof contributions>;

  constructor(private previous?: StoredAssets, private daily?: { identity: string; day: string; currency: string | null }) {}

  private accepts(target: Target, currency: string | null) {
    return (row: RecordValue) => match(target, row) !== "mismatch" &&
      pricing(accountRows(row)).units.every(unit => unit === currency);
  }

  private *histories(names: string[], assets: StoredAssets, now: number) {
    for (const target of this.targets) {
      if (target.group[3] !== stocks || target.blocked) continue;
      const account = assets.accounts.find(row => row.identity === target.identity);
      if (!account || account.issue || !account.balance) continue;
      const args = { fundKey: "", rzrqFundKey: "", manualId: "", [target.group[1]]: target.id };
      account.history = yield* stockQueries(names, args, this.ids, account.history, now,
        this.accepts(target, account.balance.currency), account.balance);
    }
  }

  next(input: unknown): StockCall[] | null {
    if (this.complete || !isRecord(input) || !Array.isArray(input.names) || !Array.isArray(input.results)) throw new Error();
    if (this.round < 2) {
      const calls = this.plan(input);
      // Empty batches require neither a worker round trip nor an owner check.
      if (calls.length) return calls;
      return this.next({ ...input, results: [] });
    }
    if (this.daily) {
      const target = this.selected;
      this.detail = target ? contributions(input.results[0], this.ids, this.accepts(target, this.daily.currency), this.daily.day) : null;
    } else {
      if (!this.history) {
        const now = Date.now();
        this.snapshot = this.finish(input.results, this.previous, now);
        this.history = this.histories(input.names, this.snapshot, now);
      }
      const step = this.history.next(input.results[0]);
      if (!step.done) return [step.value];
    }
    this.complete = true;
    return null;
  }

  private plan(input: unknown) {
    if (!isRecord(input) || !Array.isArray(input.names) || !Array.isArray(input.results)) throw new Error();
    const { names, results } = input;
    const rejected = isRecord(input.rejected) ? input.rejected : {};
    const reason = (name: string) => rejection.safeParse(rejected[name]).data ?? "unsupported";
    if (++this.round === 1) {
      if (names.includes(listing) && Array.isArray(input.scopes)) {
        const offered = input.scopes;
        const scopes = offered.includes("all") ? ["all"] : ["stock", "fund"].filter(s => offered.includes(s));
        if (scopes.length) {
          this.scopes = scopes;
          return scopes.map(scope => ({ name: listing, arguments: { scope } }));
        }
      }
      this.issue = names.includes(listing) ? "scope" : reason(listing);
      return [];
    }
    if (this.round !== 2) throw new Error();
    if (this.issue) return [];
    const lists = this.scopes.flatMap((scope, index) => {
      const row = results[index];
      if (!isRecord(row)) return [];
      const scoped = groups.filter(([, , , tool]) => scope === "all" || (tool === funds ? "fund" : "stock") === scope);
      const valid = scoped.filter(([key]) => Array.isArray(row[key]));
      if (!valid.length) return [];
      if (Object.entries(row).some(([key, value]) => Array.isArray(value) && value.length &&
        !scoped.some(([group]) => group === key))) this.issue = "partial";
      return [Object.fromEntries(scoped.map(([key]) => [key, row[key]]))];
    });
    if (!lists.length) {
      this.issue = results.some(isRecord) ? "format" : "failed";
      return [];
    }
    if (lists.length !== this.scopes.length || (this.scopes.length === 1 && this.scopes[0] !== "all")) {
      this.issue = "partial";
    }
    const calls = [];
    const seen = new Map<string, Target>();
    const agrees = (a: Target, b: Target) => {
      if (a.row.name !== b.row.name || a.row.lastSyncTime !== b.row.lastSyncTime) return false;
      const left = pricing(accountRows(a.row));
      const right = pricing(accountRows(b.row));
      return a.group[3] === funds ? isDeepStrictEqual(left.units, right.units) : isDeepStrictEqual(left, right);
    };
    for (const group of groups) {
      const [key, param] = group;
      const list = lists.flatMap(accounts => {
        const value = accounts[key];
        if (value != null && !Array.isArray(value)) this.issue = "partial";
        return Array.isArray(value) ? value : [];
      });
      for (const row of list) {
        const id = isRecord(row) && identifier(row.id);
        if (!id || !isRecord(row) || (row.param != null && row.param !== param)) {
          this.issue = "partial";
          continue;
        }
        const identity = createHash("sha256").update(JSON.stringify([param, id])).digest("hex");
        this.ids.add(id);
        const target: Target = { group, id, row, identity, directory: accountRows(row) };
        const duplicate = seen.get(identity);
        if (!duplicate) seen.set(identity, target);
        if (match(target, row) === "mismatch" ||
          (duplicate && !agrees(duplicate, target))) {
          (duplicate ?? target).blocked = "conflict";
          this.issue = "partial";
        } else if (duplicate) {
          duplicate.directory.push(...target.directory);
        }
      }
    }
    // Only resolve aliases after each selector has a single, unambiguous
    // declaration. An identity may be a target or its alias, never both.
    const ids = new Map<string, Target>();
    for (const target of seen.values()) {
      const { id, group, row } = target;
      const existing = ids.get(id);
      if (existing) {
        if (group[1] === "fundId" && existing.group[1] === "custId") {
          if (!existing.blocked && !target.blocked && typeof row.name === "string" &&
              row.name.trim() && agrees(existing, target)) {
            existing.directory.push(...target.directory);
            existing.alias = target.identity;
            continue;
          }
          if (existing.blocked || target.blocked || existing.row.name === row.name) {
            existing.blocked = target.blocked = "conflict";
          }
        }
        this.issue = "partial";
      }
      ids.set(id, target);
      this.targets.push(target);
    }
    if (this.daily) {
      const { identity } = this.daily;
      const target = this.targets.find(t => t.identity === identity);
      if (!target || target.blocked || target.group[3] !== stocks || !names.includes("queryDayProfitSummary") ||
          !this.accepts(target, this.daily.currency)(target.row)) return [];
      this.selected = target;
      return [{ name: "queryDayProfitSummary", arguments: {
        fundKey: "", rzrqFundKey: "", manualId: "", fundId: "", custId: "", date: this.daily.day,
        [target.group[1]]: target.id,
      } }];
    }
    for (const target of this.targets) {
      if (target.blocked) continue;
      const [, param, , tool] = target.group;
      if (!names.includes(tool)) {
        target.blocked = reason(tool);
        continue;
      }
      const args: Record<string, string> = tool === stocks ? { fundKey: "", rzrqFundKey: "", manualId: "" } : { fundId: "", custId: "" };
      target.index = calls.length;
      calls.push({ name: tool, arguments: { ...args, [param]: target.id } });
    }
    return calls;
  }

  private finish(results: unknown, previous?: StoredAssets, now = Date.now()): StoredAssets {
    if (this.round !== 2 || !Array.isArray(results)) throw new Error();
    if (this.issue && this.issue !== "partial") {
      return { issue: this.issue, readAt: now, accounts: previous?.accounts ?? [] };
    }
    const remaining = new Map(previous?.accounts.map(account => [account.identity, account]));
    const accounts = this.targets.map((target): StoredAccount => {
      const { group, row, index, identity } = target;
      const name = target.blocked === "conflict" ? null : label(row.name, this.ids);
      const last = remaining.get(identity);
      const alternate = target.alias ? remaining.get(target.alias) : undefined;
      const alias = alternate && (!alternate.balance || (name && name === alternate.name)) ? alternate : undefined;
      const data = index === undefined ? null : results[index];
      const association = isRecord(data) && match(target, data);
      let issue: TzzbAccount["issue"] = index === undefined ? target.blocked ?? "unsupported" :
        !isRecord(data) ? "failed" : association === "mismatch" ? "mismatch" : null;
      const result = !issue && isRecord(data) ? readBalance(target, data, now, association === "confirmed", this.ids) : null;
      if (typeof result === "string") issue = result;
      const next = typeof result === "string" ? null : result;
      if (!issue && next?.total == null) issue = "missing";
      if (next && last?.balance) issue = regression(last.balance, next) ?? issue;
      if (next && alias?.balance) {
        issue = regression(alias.balance, next) ?? issue;
        if (!next.confirmed || next.partial) issue ??= "incomplete";
      }
      // An unsuccessful switch retains the previous account under its own
      // selector. Never attach its balance to the newly preferred selector.
      if (issue && alias?.balance && !last?.balance) {
        remaining.delete(alias.identity);
        remaining.delete(identity);
        return { ...alias, issue };
      }
      remaining.delete(identity);
      if (!issue && alias) remaining.delete(alias.identity);
      if (issue && last?.balance) return { ...last, issue };
      const prior = last ?? (!issue && next?.confirmed && alias?.balance?.confirmed && name === alias.name ? alias : undefined);
      return {
        ...(last?.history && { history: last.history }),
        ...(prior?.portfolio && { portfolio: prior.portfolio }),
        ...(prior?.ranges && { ranges: prior.ranges }),
        identity, key: prior?.key ?? randomUUID(), kind: group[2], name,
        issue, balance: next,
      };
    });
    // Omission and an empty category are both ambiguous. Keep old rows
    // explicitly unconfirmed until rediscovery or a new authorization.
    for (const old of remaining.values()) {
      this.issue = "partial";
      accounts.push({ ...old, issue: "unlisted" });
    }
    return { accounts, issue: this.issue, readAt: now };
  }
}
