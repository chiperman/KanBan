import type { AssetHolding } from "@/domain/assets";

export function longbridgeMarketTimeZone(symbol: string): string {
  switch (symbol.split(".").at(-1)?.toUpperCase()) {
    case "US": return "America/New_York";
    case "HK": return "Asia/Hong_Kong";
    case "SG": return "Asia/Singapore";
    default: return "Asia/Shanghai";
  }
}

const marketDateFormats = new Map<string, Intl.DateTimeFormat>();

export function longbridgeMarketDay(symbol: string, time: number): string {
  const timeZone = longbridgeMarketTimeZone(symbol);
  let format = marketDateFormats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
    marketDateFormats.set(timeZone, format);
  }
  const parts = format.formatToParts(time);
  const value = (type: string) => parts.find((part) => part.type === type)!.value;
  return `${value("year")}-${value("month")}-${value("day")}`;
}

export function isLongbridgeQuoteHolding(holding: AssetHolding): boolean {
  return holding.assetClass !== "cash" && holding.symbol !== `CASH.${holding.currency}` && holding.symbol.trim() !== "";
}

export function longbridgeQuoteSymbols(holdings: readonly AssetHolding[]): string[] {
  const symbols = new Set<string>();
  for (const holding of holdings) {
    if (isLongbridgeQuoteHolding(holding)) symbols.add(holding.symbol);
  }
  return [...symbols];
}

/** 选择器只缩小订阅范围，授权仍以服务端持仓为准。URL 不带明文账户或持仓。 */
export async function quoteSelector(sourceId: string, accountId: string, symbol: string): Promise<string> {
  const bytes = new TextEncoder().encode(JSON.stringify([sourceId, accountId, symbol]));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return btoa(String.fromCharCode(...new Uint8Array(digest, 0, 16)))
    .replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

// Ordinary mainland shares and listed funds. Keep leading zeroes
// and refuse unknown segments or conflicting exchange labels.
export function mainlandQuoteSymbol(code: string): string | null {
  const parts = /^(?:(SH|SZ)\.?)?(\d{6})(?:\.(SH|SZ))?$/.exec(code.trim().toUpperCase());
  if (!parts) return null;
  const [, prefix, number, suffix] = parts;
  // 深交所 LOF 的证券代码区间是 160001 至 169999，保留六位代码比较。
  const shenzhenLof = number >= "160001" && number <= "169999";
  const exchange = /^(60[0135]|68[89]|5[1268])/.test(number) ? "SH"
    : shenzhenLof || /^(00[0-3]|30[01]|15[89])/.test(number) ? "SZ" : null;
  if (!exchange || (prefix && prefix !== exchange) || (suffix && suffix !== exchange)) return null;
  return number + "." + exchange;
}

export function longbridgePriceRefreshSymbols(holdings: readonly AssetHolding[]): string[] {
  return longbridgeQuoteSymbols(holdings).filter(symbol => !isLongbridgeUsOptionSymbol(symbol));
}

/** 长桥美股期权代码：标的、YYMMDD、C/P 与可变长度行权价。 */
export function isLongbridgeUsOptionSymbol(symbol: string): boolean {
  const match = /^(?:[A-Z0-9.^_-]+)(\d{6})[CP]\d+\.US$/i.exec(symbol);
  if (match === null) return false;
  const expiration = match[1];
  if (expiration === undefined) return false;
  const year = 2000 + Number(expiration.slice(0, 2));
  const month = Number(expiration.slice(2, 4));
  const day = Number(expiration.slice(4, 6));
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * 只检查图表支持的证券代码。实际持仓和行情连接由服务端核对。
 */
export function supportsLongbridgeCandlesticks(symbol: string): boolean {
  return (
    !isLongbridgeUsOptionSymbol(symbol) &&
    /^[A-Z0-9.^_-]+\.(?:US|HK|SH|SZ|SG)$/i.test(symbol)
  );
}
