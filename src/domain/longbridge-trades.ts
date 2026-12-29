import { shanghaiDay } from "./daily-asset-snapshots";
import { decimalMultiply } from "./decimal";
import { longbridgeMarketDay } from "./longbridge-symbols";

export type LongbridgeTradeSide = "buy" | "sell" | "unknown";
export type LongbridgeTradeDayScope = "account" | "market";

export interface LongbridgeTrade {
  tradeId: string;
  orderId: string | null;
  symbol: string;
  side: LongbridgeTradeSide;
  price: string;
  quantity: string;
  amount: string;
  currency: string;
  tradeDoneAt: string;
  accountDay: string;
  marketDay: string;
}

export interface LongbridgeTradeDaySummary {
  day: string;
  count: number;
  buyCount: number;
  sellCount: number;
}

export interface LongbridgeTradeSync {
  lastSuccessfulAt: string | null;
  lastAttemptAt: string | null;
  refreshFailed: boolean;
}

export interface LongbridgeTradeDayFilter {
  scope: LongbridgeTradeDayScope;
  fromDay?: string;
  toDay?: string;
  symbol?: string;
  refresh?: boolean;
}

export interface LongbridgeTradeListFilter extends LongbridgeTradeDayFilter {
  side?: LongbridgeTradeSide;
  search?: string;
  limit: number;
  offset: number;
}

const decimalPattern = /^-?\d+(?:\.\d+)?$/;
const dayPattern = /^\d{4}-\d{2}-\d{2}$/;

function requiredText(value: unknown): string {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  throw new Error("长桥成交记录字段无效");
}

function optionalText(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  return requiredText(value);
}

function decimalText(value: unknown): string {
  if (typeof value === "number" && Number.isFinite(value)) value = String(value);
  if (typeof value !== "string" || !decimalPattern.test(value.trim())) {
    throw new Error("长桥成交价格或数量无效");
  }
  return value.trim();
}

function absoluteDecimal(value: string): string {
  return value.startsWith("-") ? value.slice(1) : value;
}

function tradeSide(value: unknown): LongbridgeTradeSide {
  if (typeof value !== "string") return "unknown";
  switch (value.trim().toLowerCase()) {
    case "buy":
      return "buy";
    case "sell":
      return "sell";
    default:
      return "unknown";
  }
}

function tradeCurrency(symbol: string): string {
  switch (symbol.split(".").at(-1)?.toUpperCase()) {
    case "US":
      return "USD";
    case "HK":
      return "HKD";
    case "SH":
    case "SZ":
      return "CNY";
    case "SG":
      return "SGD";
    default:
      return "";
  }
}

function tradeTime(value: unknown): string {
  const text = requiredText(value);
  const time = Date.parse(text);
  if (!Number.isFinite(time)) throw new Error("长桥成交时间无效");
  return new Date(time).toISOString();
}

function normalizeRecord(value: unknown): LongbridgeTrade {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("长桥成交记录字段无效");
  }
  const row = value as Record<string, unknown>;
  const symbol = requiredText(row.symbol);
  const price = decimalText(row.price);
  const quantity = decimalText(row.quantity);
  const tradeDoneAt = tradeTime(row.trade_done_at ?? row.time);
  return {
    tradeId: requiredText(row.trade_id),
    orderId: optionalText(row.order_id),
    symbol,
    side: tradeSide(row.side),
    price,
    quantity,
    amount: decimalMultiply(absoluteDecimal(price), absoluteDecimal(quantity)),
    currency: tradeCurrency(symbol),
    tradeDoneAt,
    accountDay: shanghaiDay(tradeDoneAt),
    marketDay: longbridgeMarketDay(symbol, Date.parse(tradeDoneAt)),
  };
}

function sameTrade(left: LongbridgeTrade, right: LongbridgeTrade): boolean {
  return left.orderId === right.orderId &&
    left.symbol === right.symbol &&
    left.price === right.price &&
    left.quantity === right.quantity &&
    left.tradeDoneAt === right.tradeDoneAt;
}

/** 合并历史与当日响应；重复成交只合并未知方向，不覆盖已知成交事实。 */
export function mergeLongbridgeTradeRecords(
  ...batches: readonly unknown[]
): LongbridgeTrade[] {
  const merged = new Map<string, LongbridgeTrade>();
  for (const batch of batches) {
    if (!Array.isArray(batch)) throw new Error("长桥成交记录响应无效");
    for (const raw of batch) {
      const next = normalizeRecord(raw);
      const existing = merged.get(next.tradeId);
      if (!existing) {
        merged.set(next.tradeId, next);
        continue;
      }
      if (!sameTrade(existing, next)) throw new Error("长桥重复成交记录内容不一致");
      if (existing.side !== "unknown" && next.side !== "unknown" && existing.side !== next.side) {
        throw new Error("长桥重复成交记录方向不一致");
      }
      if (existing.side === "unknown" && next.side !== "unknown") {
        merged.set(next.tradeId, next);
      }
    }
  }
  return [...merged.values()].sort((left, right) =>
    Date.parse(left.tradeDoneAt) - Date.parse(right.tradeDoneAt) ||
    left.tradeId.localeCompare(right.tradeId));
}

/** 插件边界落库前再次校验，避免把结构不完整的读取当成“没有成交”。 */
export function validateLongbridgeTrades(value: unknown): LongbridgeTrade[] {
  if (!Array.isArray(value)) throw new Error("长桥成交记录响应无效");
  const ids = new Set<string>();
  return value.map((item) => {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      throw new Error("长桥成交记录字段无效");
    }
    const row = item as Record<string, unknown>;
    const trade = row as unknown as LongbridgeTrade;
    if (typeof trade.tradeId !== "string" || !trade.tradeId ||
        (trade.orderId !== null && typeof trade.orderId !== "string") ||
        typeof trade.symbol !== "string" || !trade.symbol ||
        !["buy", "sell", "unknown"].includes(trade.side) ||
        typeof trade.price !== "string" || !decimalPattern.test(trade.price) ||
        typeof trade.quantity !== "string" || !decimalPattern.test(trade.quantity) ||
        typeof trade.amount !== "string" || !decimalPattern.test(trade.amount) ||
        typeof trade.currency !== "string" ||
        typeof trade.tradeDoneAt !== "string" || !Number.isFinite(Date.parse(trade.tradeDoneAt)) ||
        typeof trade.accountDay !== "string" || !dayPattern.test(trade.accountDay) ||
        typeof trade.marketDay !== "string" || !dayPattern.test(trade.marketDay)) {
      throw new Error("长桥成交记录字段无效");
    }
    const validDay = (value: string) => {
      const [year, month, day] = value.split("-").map(Number);
      const date = new Date(Date.UTC(year, month - 1, day));
      return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
    };
    const tradeTime = Date.parse(trade.tradeDoneAt);
    if (!validDay(trade.accountDay) || !validDay(trade.marketDay) ||
        trade.accountDay !== shanghaiDay(trade.tradeDoneAt) ||
        trade.marketDay !== longbridgeMarketDay(trade.symbol, tradeTime) ||
        trade.currency !== tradeCurrency(trade.symbol) ||
        trade.amount !== decimalMultiply(absoluteDecimal(trade.price), absoluteDecimal(trade.quantity))) {
      throw new Error("长桥成交记录字段无效");
    }
    if (ids.has(trade.tradeId)) throw new Error("长桥成交编号重复");
    ids.add(trade.tradeId);
    return trade;
  });
}
