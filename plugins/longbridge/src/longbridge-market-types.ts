export interface LongbridgeQuotePoint {
  lastDone: string;
  timestamp: number | string;
}

export interface LongbridgeQuote extends LongbridgeQuotePoint {
  symbol: string;
  prevClose: string | null;
  tradeStatus?: string;
  /** Longbridge 仅在可由请求规则直接判断时标注延迟。 */
  delivery?: "delayed" | "unknown";
  preMarketQuote?: LongbridgeQuotePoint | null;
  postMarketQuote?: LongbridgeQuotePoint | null;
  overnightQuote?: LongbridgeQuotePoint | null;
}

export interface LongbridgeServeDailyCandle {
  symbol: string;
  close: string;
  timestamp: number;
  tradeSession: "intraday";
}

export interface LongbridgeServeCandlestick {
  timestamp: number;
  open: string;
  high: string;
  low: string;
  close: string;
  volume: string;
  turnover: string;
}

export interface LongbridgeServeTrendPoint {
  timestamp: number;
  close: string;
}
