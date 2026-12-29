import { longbridgeQuoteTime } from "@/domain/longbridge-realtime";
import type { LongbridgeServeCandlestick, LongbridgeServeDailyCandle, LongbridgeServeTrendPoint } from "./longbridge-market-types";
import { LongbridgeServeClient } from "./longbridge-serve-client";
import type { LongbridgeHoldingCandlestickPeriod } from "@/server/ports";

type Serve = Pick<LongbridgeServeClient, "call" | "close">;

function decimal(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^[0-9]+(?:[.][0-9]+)?$/.test(value)) {
    throw new Error("长桥 serve K 线 " + field + " 格式无效");
  }
  return value;
}

function candlestick(value: unknown): LongbridgeServeCandlestick {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("长桥 serve K 线响应格式无效");
  }
  const raw = value as Record<string, unknown>;
  // serve 的 candlesticks 默认返回常规盘；拒绝混入盘前、盘后或未知时段。
  if (raw.trade_session !== "Intraday") throw new Error("长桥 serve K 线不是常规盘数据");
  const time = longbridgeQuoteTime(raw.timestamp);
  if (time === null || time < 0) throw new Error("长桥 serve K 线时间格式无效");
  const volume = typeof raw.volume === "number" && Number.isSafeInteger(raw.volume) && raw.volume >= 0
    ? String(raw.volume) : raw.volume;
  return {
    timestamp: Math.floor(time / 1_000),
    open: decimal(raw.open, "open"), high: decimal(raw.high, "high"),
    low: decimal(raw.low, "low"), close: decimal(raw.close, "close"),
    volume: decimal(volume, "volume"), turnover: decimal(raw.turnover, "turnover"),
  };
}

/** 所有 K 线通过 CLI serve 读取。 */
export class LongbridgeServeMarketData {
  private shared: { client: Serve; readers: number; timer?: ReturnType<typeof setTimeout> } | null = null;

  constructor(
    private readonly createClient: () => Serve = () => new LongbridgeServeClient(),
    private readonly idleTimeoutMs = 0,
  ) {}

  async close(): Promise<void> {
    const shared = this.shared;
    this.shared = null;
    if (shared?.timer) clearTimeout(shared.timer);
    await shared?.client.close();
  }

  private async withClient<T>(read: (client: Serve) => Promise<T>): Promise<T> {
    if (this.idleTimeoutMs <= 0) {
      const client = this.createClient();
      try { return await read(client); }
      finally { await client.close(); }
    }
    const shared = this.shared ??= { client: this.createClient(), readers: 0 };
    if (shared.timer) clearTimeout(shared.timer);
    shared.readers++;
    try { return await read(shared.client); }
    catch (error) {
      if (this.shared === shared) await this.close();
      throw error;
    } finally {
      shared.readers--;
      if (this.shared === shared && shared.readers === 0) {
        shared.timer = setTimeout(() => { void this.close(); }, this.idleTimeoutMs);
        shared.timer.unref();
      }
    }
  }

  private async candles(client: Serve, symbol: string, period: string, count: number): Promise<LongbridgeServeCandlestick[]> {
    const result = await client.call("quote.candlesticks", { symbol, period, count, adjust: "none" });
    if (!Array.isArray(result)) throw new Error("长桥 serve K 线列表缺失");
    return result.map(candlestick);
  }

  async readCandlesticks(symbol: string, period: LongbridgeHoldingCandlestickPeriod, count: number): Promise<LongbridgeServeCandlestick[]> {
    return this.withClient(client => this.candles(client, symbol, period === "min-1" ? "1m" : period, count));
  }

  async readFiveDayTrend(symbol: string, count: number): Promise<LongbridgeServeTrendPoint[]> {
    return this.withClient(async client =>
      (await this.candles(client, symbol, "5m", count)).map(({ timestamp, close }) => ({ timestamp, close })));
  }

  async readDailyCandles(symbols: string[]): Promise<LongbridgeServeDailyCandle[]> {
    if (!symbols.length) return [];
    return this.withClient(async client => {
      const result: LongbridgeServeDailyCandle[] = [];
      // 同一已验身的 serve 内成对读取。整组收尾后再继续，失败时不提前关闭连接。
      const readLatest = async (symbol: string): Promise<LongbridgeServeDailyCandle> => {
        const candles = await this.candles(client, symbol, "day", 3);
        const latest = candles.reduce<LongbridgeServeCandlestick | undefined>((latest, candle) =>
          !latest || candle.timestamp > latest.timestamp ? candle : latest, undefined);
        if (!latest) throw new Error("长桥日 K 缺少数据：" + symbol);
        return { symbol, close: latest.close, timestamp: latest.timestamp, tradeSession: "intraday" };
      };
      for (let index = 0; index < symbols.length; index += 2) {
        const pair = await Promise.allSettled(symbols.slice(index, index + 2).map(readLatest));
        for (const item of pair) {
          if (item.status === "rejected") throw item.reason;
          result.push(item.value);
        }
      }
      return result;
    });
  }
}
