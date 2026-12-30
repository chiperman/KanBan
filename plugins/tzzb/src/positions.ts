import { decimalAdd, decimalCompare, decimalMultiply, decimalSubtract } from "@/domain/decimal";
import { isCalendarDay, isRecord, type RecordValue } from "@/shared/guards";
import type { TzzbDiagnostic, TzzbHoldingsIssue, TzzbIssue, TzzbSnapshot } from "@/shared/tzzb-preview";

export class PreviewError extends Error {
  constructor(message: string, readonly category?: TzzbDiagnostic["category"]) {
    super(message);
  }
}

export function transportCategory(error: unknown): TzzbDiagnostic["category"] {
  return error instanceof Error && error.name === "TimeoutError" ? "timeout" : "network";
}

export function failureCategory(error: unknown): TzzbDiagnostic["category"] {
  if (error instanceof PreviewError && error.category) return error.category;
  if (error instanceof AccountError) return "mismatch";
  if (error instanceof AuthorizationError || error instanceof QueryError) {
    if (error.issue === "reauthorize") return "denied";
    if (error.issue !== "connection") return error.issue;
  }
  return error instanceof PreviewError ? "invalid" : "failed";
}
export class AccountError extends PreviewError {}
export class AuthorizationError extends PreviewError {
  constructor(readonly issue: "connection" | "reauthorize", message: string, category?: TzzbDiagnostic["category"]) {
    super(message, category);
  }
}
export class QueryError extends PreviewError {
  constructor(readonly issue: "network" | "connection" | "timeout" | "reauthorize", message: string, category?: TzzbDiagnostic["category"]) {
    super(message, category);
  }
}
export function requirePreview(condition: unknown, message: string): asserts condition {
  if (!condition) throw new PreviewError(message);
}

export function issueForError(error: unknown): TzzbIssue | null {
  if (error instanceof AccountError) return "mismatch";
  if (error instanceof AuthorizationError || error instanceof QueryError) return error.issue;
  return null;
}

export function selectBroker(data: RecordValue) {
  const accounts = data.fund_key;
  if (!Array.isArray(accounts) || !accounts.length) {
    throw new AccountError("电脑端未返回普通股票账户。请在手机投资账本中选择「电脑查看 → 上传数据」，再重新读取。");
  }
  const ordinary = accounts.map((row: unknown) => {
    requirePreview(isRecord(row) && (row.param === undefined || row.param === "fundKey") &&
      (typeof row.id === "string" || Number.isSafeInteger(row.id)), "普通账户标识格式异常，未查询持仓。");
    const id = String(row.id).trim();
    requirePreview(id && id !== "0" && id.length <= 512, "普通账户标识缺失，未查询持仓。");
    return { id, name: String(row.name ?? "").trim(), sync: row.lastSyncTime };
  });
  const named = ordinary.filter(a => /华林/.test(a.name) && !/信用|两融|融资融券|手工/.test(a.name));
  if (named.length === 1) return { ...named[0], named: true };
  // Only after the owner has confirmed the single ordinary account at launch.
  const only = ordinary[0];
  if (ordinary.length !== 1 || !/^(?:(?:普通)?(?:股票|证券|券商|资金|A股)?账[户号][\s*＊·\d()（）_-]*|[\d*＊\s-]{4,25})$/u.test(only.name)) {
    throw new AccountError("不能唯一识别华林普通账户，未读取任何账户的持仓。");
  }
  return { ...only, named: false };
}

export function beijingTime(time: number) {
  return new Date(time + 8 * 3600000).toISOString().slice(0, 19).replace("T", " ");
}

function syncTime(value: unknown): number | null {
  if (value == null || value === "") return null;
  const raw = String(value).trim().replaceAll("/", "-");
  let time: number;
  if (/^(?:\d{10}|\d{13})$/.test(raw)) time = Number(raw) * (raw.length === 10 ? 1000 : 1);
  else {
    const parts = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}:\d{2})?$/.exec(raw);
    if (!parts || !isCalendarDay(parts[1])) return null;
    time = Date.parse(parts[1] + "T" + parts[2] + (parts[3] ?? "+08:00"));
  }
  return Number.isFinite(time) && time > 0 && time <= Date.now() + 120000 ? time : null;
}

function amount(raw: unknown) {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  if (typeof raw === "number" && Math.abs(raw) > Number.MAX_SAFE_INTEGER) return null;
  const value = String(raw).trim();
  if (!/^[+-]?(?:\d{1,20}|\d{1,3}(?:,\d{3}){1,6})(?:\.\d{1,12})?$/.test(value)) return null;
  return value.replaceAll(",", "");
}

const cashKeys = ["fundBalance", "fundsBalance", "cashBalance", "capitalBalance", "moneyBalance",
  "cashAmount", "balance", "currentBalance", "cash", "funds", "cashAsset", "fundBalanceAmount"];
const labels = {
  stockName: "名称", stockCode: "证券代码", holdQuantity: "持有数量", availableQuantity: "可用数量",
  currentPrice: "现价", costPrice: "成本价", marketValue: "市值", holdProfit: "持有盈亏",
  holdRate: "持有收益率", todayProfit: "当日盈亏", todayRate: "当日收益率", positionRatio: "仓位",
  closeProfit: "口径待核", closeRate: "口径待核",
};

// Only field names declared here may leave the plugin. Remote keys can contain identifiers.
function fieldPresent(key: string, raw: unknown) {
  if (key === "stockName") return typeof raw === "string" && /[\p{Letter}\d]/u.test(raw);
  if (key === "stockCode") return typeof raw === "string" && /^[A-Za-z0-9._-]{1,24}$/.test(raw.trim());
  if (typeof raw === "string" && /(?:Rate|Ratio)$/.test(key)) return amount(raw.trim().replace(/[%％]$/, "")) !== null;
  return amount(raw) !== null;
}

// Never serialize this comparison sample. It contains a private account identifier.
type Amount = string | null;
export type Sample = {
  accountId: string;
  syncedAt: number | null;
  asset: Amount;
  market: Amount;
  available: Amount;
  balances: Map<string, string>;
  positions: Map<string, { quantity: string; price: Amount; cost: Amount; profit: Amount }>;
};

export function inspectPositions(data: RecordValue, account: ReturnType<typeof selectBroker>):
  { lines: string[]; complete: boolean; sample?: Sample; snapshot?: TzzbSnapshot } {
  if (Object.hasOwn(data, "fundKey") && String(data.fundKey) !== account.id) {
    throw new AccountError("持仓响应与所选账户不符，结果已丢弃。");
  }
  const rows = data.holdings;
  requirePreview(Array.isArray(rows) && rows.every(isRecord), "未取得结构化持仓列表，不能视为清仓。");
  const syncedAt = syncTime(account.sync);
  const lines = [account.named ? "已匹配华林普通账户" : "唯一普通账户，接口未注明券商",
    "账本同步时间　" + (syncedAt === null ? "缺失或时间异常" : beijingTime(syncedAt) + "（北京时间）")];
  const asset = amount(data.totalAsset), market = amount(data.totalMarketValue), available = amount(data.availableFunds);
  const cash = cashKeys.filter(k => amount(data[k]) !== null);
  const accountFields = [
    asset !== null && "总资产 totalAsset", market !== null && "总市值 totalMarketValue",
    available !== null && "可用资金 availableFunds",
    fieldPresent("positionRatio", data.positionRatio) && "账户仓位 positionRatio",
    amount(data.totalProfit) !== null && "总盈亏 totalProfit",
  ].filter(Boolean);
  lines.push("账户字段　" + (accountFields.join("、") || "未识别"));
  lines.push(cash.length ? "独立余额候选　" + cash.join("、") + "，仍需核实口径" : "未识别到独立的现金余额，不能用可用资金代替");
  if (market !== null && asset !== null) {
    if (available !== null) lines.push(decimalCompare(decimalAdd(market, available), asset) === 0
      ? "本次总市值加可用资金与总资产相符" : "可用资金不能解释全部差额");
    if (cash.length) lines.push(cash.some(k => decimalCompare(decimalAdd(market, amount(data[k])!), asset) === 0)
      ? "存在与总资产相符的余额候选" : "余额候选与总资产不符");
  }
  const active: RecordValue[] = [];
  const codes = new Set<string>();
  const issues = new Set<TzzbHoldingsIssue>();
  const holdings: TzzbSnapshot["holdings"] = [];
  for (const row of rows) {
    const quantity = amount(row.holdQuantity);
    const value = amount(row.marketValue);
    const code = String(row.stockCode ?? "").trim();
    if (quantity === null || decimalCompare(quantity, "0") < 0 ||
        !fieldPresent("stockCode", row.stockCode) || codes.has(code) || value === null) {
      issues.add("invalid-row");
      continue;
    }
    if (decimalCompare(quantity, "0") === 0) {
      if (decimalCompare(value, "0") !== 0) issues.add("invalid-row");
      continue;
    }
    codes.add(code);
    active.push(row);
    holdings.push({
      name: fieldPresent("stockName", row.stockName) ? String(row.stockName).trim() : null,
      code, quantity,
      price: amount(row.currentPrice), cost: amount(row.costPrice), value, profit: amount(row.holdProfit),
    });
  }
  lines.push("持仓返回 " + rows.length + " 行，可读正数量 " + active.length + " 行");
  const fields = active.length ? active : rows;
  for (const [key, label] of Object.entries(labels)) {
    if (!fields.some(row => Object.hasOwn(row, key))) continue;
    const count = fields.filter(row => fieldPresent(key, row[key])).length;
    lines.push(label + " " + key + "　" + count + "/" + fields.length + " 行可读");
  }
  if (issues.has("invalid-row")) lines.push("部分持仓行字段不完整、代码重复或数量异常，未纳入明细核对");
  const sum = decimalAdd(...holdings.map(row => row.value!));
  const matches = market !== null && decimalCompare(sum, market) === 0;
  if (market === null) issues.add("market-missing");
  else if (!matches) issues.add("market-total");
  const prices = holdings.every(row => {
    const px = row.price;
    if (px === null || decimalCompare(px, "0") <= 0 || row.value === null) return false;
    const delta = decimalSubtract(decimalMultiply(px, row.quantity), row.value);
    return decimalCompare(delta, "-0.01") >= 0 && decimalCompare(delta, "0.01") <= 0;
  });
  if (!prices) issues.add("price-value");
  lines.push(!active.length && market !== null && decimalCompare(market, "0") === 0
    ? "持仓列表为空，总市值为 0，按空仓核对"
    : matches ? "逐项市值之和与总市值一致" : "逐项市值之和与总市值待核",
    prices ? "每行股数乘现价与市值相符（误差不超过一分）" : "现价缺失或逐项市值待核");
  if (syncedAt === null) lines.push("同花顺未提供有效同步时间，不能作为当前账本使用");
  if (asset === null) lines.push("同花顺未提供有效总资产，不能形成可信账本总额");
  const sample: Sample = {
    accountId: account.id, syncedAt, asset, market, available,
    balances: new Map(cash.map(k => [k, amount(data[k])!])),
    positions: new Map(holdings.map(row => [row.code, {
      quantity: row.quantity, price: row.price, cost: row.cost, profit: row.profit,
    }])),
  };
  const holdingsCheck: TzzbSnapshot["holdingsCheck"] = {
    status: issues.size ? "unverified" : "verified",
    issues: [...issues],
    reportedRows: rows.length,
  };
  if (asset === null || syncedAt === null) return { lines, complete: false, sample };
  const snapshot: TzzbSnapshot = {
    brokerNamed: account.named, syncedAt, asset, market, available,
    holdings, holdingsCheck,
  };
  return { lines, complete: holdingsCheck.status === "verified", sample, snapshot };
}

function difference(a: Amount, b: Amount) {
  if (a === null || b === null) return "无法比较";
  return decimalCompare(a, b) === 0 ? "不变" : "变化";
}

export function compareSamples(before: Sample, after: Sample) {
  requirePreview(before.accountId === after.accountId, "账户发生变化，拒绝比较。");
  const common = [...before.positions.keys()].filter(k => after.positions.has(k));
  const changes = (key: "quantity" | "price" | "profit" | "cost") => {
    const states = common.map(k => difference(before.positions.get(k)![key], after.positions.get(k)![key]));
    const known = states.filter(s => s !== "无法比较").length;
    return known ? states.filter(s => s === "变化").length + "/" + known + " 项变化" : "无法比较";
  };
  const sync = before.syncedAt === null || after.syncedAt === null ? "无法比较"
    : after.syncedAt === before.syncedAt ? "不变" : after.syncedAt > before.syncedAt ? "前进" : "回退";
  const balances = [...after.balances].filter(([k]) => before.balances.has(k))
    .map(([k, value]) => k + " " + difference(before.balances.get(k)!, value));
  return [
    "同一普通账户，账本同步时间" + sync,
    "证券新增 " + (after.positions.size - common.length) + " 项，减少 " + (before.positions.size - common.length) + " 项",
    "共同持仓　股数 " + changes("quantity") + "，成本价 " + changes("cost"),
    "行情与盈亏　现价 " + changes("price") + "，持有盈亏 " + changes("profit"),
    "总市值" + difference(before.market, after.market) + "，总资产" + difference(before.asset, after.asset) +
      "，可用资金" + difference(before.available, after.available),
    balances.length ? "余额候选　" + balances.join("、") : "无可比较的独立余额字段",
  ];
}
