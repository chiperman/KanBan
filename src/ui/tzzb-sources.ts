import type { WorkbenchSource } from "@/domain/asset-sources";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { decimalAdd, decimalCompare, decimalSubtract } from "@/domain/decimal";
import { longbridgeQuotePrice, longbridgeQuoteTime, repriceSecurities, type ReceivedQuote } from "@/domain/longbridge-realtime";
import { mainlandQuoteSymbol } from "@/domain/longbridge-symbols";
import { tzzbQuoteSymbols } from "@/domain/tzzb-holdings";
import { previewIssues, type TzzbSnapshot, type TzzbStatus } from "@/shared/tzzb-preview";

export type LocalTzzbSource = WorkbenchSource & {
  kind: "plugin:tzzb";
  displayName: "同花顺";
  tzzb: TzzbSnapshot;
  quoteSummary?: { latest: number; applied: number; market: string };
};

export function isLocalTzzbSource(source: WorkbenchSource): source is LocalTzzbSource {
  return source.kind === "plugin:tzzb" && "tzzb" in source;
}

export function validTzzbQuoteTime({ quote, observedAt }: ReceivedQuote) {
  const time = longbridgeQuoteTime(quote.timestamp);
  const observed = Date.parse(observedAt);
  const price = longbridgeQuotePrice(quote.last_done);
  if (time === null || !Number.isFinite(observed) || time > observed + 120_000 ||
      price === null || decimalCompare(price, "0") <= 0) return null;
  return time;
}

export function applyTzzbQuotes<T extends LocalTzzbSource>(source: T, quotes: ReadonlyMap<string, ReceivedQuote>): T {
  const { tzzb, snapshot } = source;
  if (!tzzb.syncedAt || !quotes.size || source.lifecycle === "disconnected" || source.sync.error) return source;
  const usable = new Map<string, ReceivedQuote>();
  let latest = source.quoteSummary?.latest ?? 0;
  for (const symbol of tzzbQuoteSymbols(tzzb)) {
    const received = quotes.get(symbol);
    if (!received || received.quote.symbol !== symbol) continue;
    const time = validTzzbQuoteTime(received);
    if (time === null) continue;
    latest = Math.max(latest, time);
    if (time >= tzzb.syncedAt) usable.set(symbol, received);
  }
  if (!latest) return source;
  const priced = repriceSecurities(snapshot, usable, holding => mainlandQuoteSymbol(holding.symbol));
  if (!priced && latest === source.quoteSummary?.latest) return source;
  const holdings = priced?.holdings ?? snapshot.holdings;
  const applied = holdings.filter(holding => holding.quoteEvidence?.provider.name === "longbridge").length;
  const amount = priced?.amount ?? snapshot.total.amount;
  const market = decimalAdd(tzzb.market, decimalSubtract(amount, tzzb.asset));
  return {
    ...source,
    quoteSummary: { latest, applied, market },
    snapshot: priced ? { ...snapshot, holdings, total: { ...snapshot.total, amount } } : snapshot,
  };
}

// A fresh MCP response may still contain a prior day's broker balances.
export function tzzbPriorDay(snapshot: TzzbSnapshot, readAt?: number | null) {
  return !!snapshot.syncedAt && !!readAt && shanghaiDay(new Date(snapshot.syncedAt)) < shanghaiDay(new Date(readAt));
}

/** Only for the current presentation. Keep the original source ID for
 * navigation and comparison, without publishing the broker's account ID. */
export function tzzbDisplaySource(target: Pick<WorkbenchSource, "id" | "accountId">, status: TzzbStatus): LocalTzzbSource | null {
  const { snapshot, readAt, issue } = status;
  if (!status.connected || !snapshot || !readAt || !snapshot.syncedAt) return null;
  const syncedAt = new Date(snapshot.syncedAt).toISOString();
  const read = new Date(readAt).toISOString();
  const money = (amount: string) => ({ amount, currency: "CNY" });
  return {
    id: target.id, accountId: target.accountId, kind: "plugin:tzzb", investmentBookId: "a-shares",
    label: "A股", displayName: "同花顺", tzzb: snapshot,
    sync: {
      lastSuccessfulAt: syncedAt, lastAttemptAt: read,
      status: issue || tzzbPriorDay(snapshot, readAt) ? "expired" : "current",
      error: issue ? previewIssues[issue] : null,
    },
    snapshot: {
      total: money(snapshot.asset), syncedAt, exchangeRates: [],
      coverage: {
        totalIsAuthoritative: true, status: "partial", products: [],
        excludedPositiveAccounts: [], unexplainedValue: null,
      },
      holdings: snapshot.holdings.map(row => ({
        symbol: row.code, name: row.name ?? row.code, assetClass: "securities",
        currency: "CNY", quantity: row.quantity, currentPrice: money(row.price),
        marketValue: row.value, sourceMarketValue: money(row.value), costPrice: row.cost,
        platformProfit: row.profit, changePercent: null,
        valuation: { status: "valued", priceSource: "同花顺投资账本", pricedAt: read },
        quoteEvidence: {
          session: "unknown", quotedAt: null, observedAt: read,
          freshness: issue ? "retained" : "current", delivery: "unknown",
          provider: { name: "同花顺", tradeStatus: null },
        },
      })),
    },
  };
}
