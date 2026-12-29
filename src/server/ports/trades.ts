import type {
  LongbridgeTrade,
  LongbridgeTradeDayFilter,
  LongbridgeTradeDaySummary,
  LongbridgeTradeListFilter,
  LongbridgeTradeSync,
} from "@/domain/longbridge-trades";
import type { AssetSourceSummary } from "./sources";

export interface LongbridgeTradeReader {
  readTrades(input: {
    source: AssetSourceSummary;
  }): Promise<LongbridgeTrade[]>;
}

export interface LongbridgeTradeDaysResult {
  days: LongbridgeTradeDaySummary[];
  sync: LongbridgeTradeSync;
}

export interface LongbridgeTradeListResult {
  trades: LongbridgeTrade[];
  total: number;
  sync: LongbridgeTradeSync;
}

/** 当前账户的只读成交事实；不参与余额、成本、收益或快照计算。 */
export interface LongbridgeTradeHistory {
  days(source: AssetSourceSummary, filter: LongbridgeTradeDayFilter): Promise<LongbridgeTradeDaysResult>;
  list(source: AssetSourceSummary, filter: LongbridgeTradeListFilter): Promise<LongbridgeTradeListResult>;
}
