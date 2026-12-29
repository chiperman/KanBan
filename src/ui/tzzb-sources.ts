import type { AssetHolding } from "@/domain/assets";
import type { WorkbenchSource } from "@/domain/asset-sources";
import type { AssetSyncDiagnostic } from "@/domain/asset-sync";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { decimalAdd, decimalCompare, decimalSubtract } from "@/domain/decimal";
import { longbridgeQuotePrice, longbridgeQuoteTime, repriceSecurities, type ReceivedQuote } from "@/domain/longbridge-realtime";
import { mainlandQuoteSymbol } from "@/domain/longbridge-symbols";
import { tzzbQuoteSymbols } from "@/domain/tzzb-holdings";
import {
  previewIssues, tzzbDiagnosticCode, tzzbRetryable, type TzzbIssue, type TzzbSnapshot, type TzzbStatus,
} from "@/shared/tzzb-preview";

export type LocalTzzbSource = WorkbenchSource & {
  kind: "plugin:tzzb";
  displayName: "同花顺";
  tzzb: TzzbSnapshot;
  /** Longbridge is an independent display estimate. It never replaces the ledger snapshot. */
  quoteValuation?: {
    latest: number;
    applied: number;
    market: string | null;
    estimatedTotal: string;
    holdings: AssetHolding[];
  };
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
  if (!tzzb.syncedAt || !quotes.size || source.lifecycle === "disconnected" || source.sync.error ||
      tzzb.holdingsCheck.status !== "verified" || !tzzb.holdings.length) return source;
  const usable = new Map<string, ReceivedQuote>();
  let latest = source.quoteValuation?.latest ?? 0;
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
  if (!priced && latest === source.quoteValuation?.latest) return source;
  const holdings = priced?.holdings ?? snapshot.holdings;
  const applied = holdings.filter(holding => holding.quoteEvidence?.provider.name === "longbridge").length;
  const estimatedTotal = priced?.amount ?? tzzb.asset;
  const market = priced && tzzb.market !== null
    ? decimalAdd(tzzb.market, decimalSubtract(estimatedTotal, tzzb.asset)) : tzzb.market;
  return {
    ...source,
    quoteValuation: { latest, applied, market, estimatedTotal, holdings },
  };
}

// A fresh MCP response may still contain a prior day's broker balances.
export function tzzbPriorDay(snapshot: TzzbSnapshot, readAt?: number | null) {
  return !!snapshot.syncedAt && !!readAt && shanghaiDay(new Date(snapshot.syncedAt)) < shanghaiDay(new Date(readAt));
}

function diagnostic(issue: TzzbIssue | null): AssetSyncDiagnostic | undefined {
  if (!issue) return undefined;
  const category: AssetSyncDiagnostic["category"] = issue === "reauthorize" || issue === "mismatch"
    ? "authentication" : issue === "network" ? "network" : issue === "timeout" ? "timeout"
      : issue === "holdingMismatch" || issue === "stale" || issue === "older"
        ? "invalid-response" : "unknown";
  return {
    stage: issue === "storage" ? "persist" : issue === "holdingMismatch" || issue === "stale" ? "response" : "request",
    category, httpStatus: null, code: tzzbDiagnosticCode(issue), durationMs: 0, retryable: tzzbRetryable(issue),
  };
}

/** Only for the current presentation. Keep the original source ID for
 * navigation and comparison, without publishing the broker's account ID. */
export function tzzbDisplaySource(target: Pick<WorkbenchSource, "id" | "accountId">, status: TzzbStatus): LocalTzzbSource | null {
  const { snapshot, lastSuccessfulAt, lastAttemptAt, issue } = status;
  if (!status.connected || !snapshot || !lastSuccessfulAt || !snapshot.syncedAt) return null;
  const syncedAt = new Date(snapshot.syncedAt).toISOString();
  const read = new Date(lastSuccessfulAt).toISOString();
  const attempted = new Date(lastAttemptAt ?? lastSuccessfulAt).toISOString();
  const prior = tzzbPriorDay(snapshot, lastAttemptAt ?? lastSuccessfulAt);
  const effectiveIssue = issue ?? (prior ? "stale" : null);
  const verified = snapshot.holdingsCheck.status === "verified";
  const money = (amount: string) => ({ amount, currency: "CNY" });
  return {
    id: target.id, accountId: target.accountId, kind: "plugin:tzzb", investmentBookId: "a-shares",
    label: "A股", displayName: "同花顺", tzzb: snapshot,
    sync: {
      lastSuccessfulAt: read, lastAttemptAt: attempted,
      status: effectiveIssue ? "expired" : "current",
      error: effectiveIssue ? previewIssues[effectiveIssue] : null,
      diagnostic: diagnostic(effectiveIssue),
    },
    snapshot: {
      total: money(snapshot.asset), syncedAt, exchangeRates: [],
      coverage: {
        totalIsAuthoritative: true, status: "partial", products: [],
        excludedPositiveAccounts: [], unexplainedValue: null,
      },
      holdings: snapshot.holdings.map(row => ({
        symbol: row.code, name: row.name ?? row.code, assetClass: "securities",
        currency: "CNY", quantity: row.quantity,
        currentPrice: verified && row.price !== null ? money(row.price) : null,
        marketValue: verified ? row.value : null,
        sourceMarketValue: verified && row.value !== null ? money(row.value) : null,
        costPrice: verified ? row.cost : null,
        platformProfit: verified ? row.profit : null, changePercent: null,
        valuation: verified && row.value !== null && row.price !== null
          ? { status: "valued", priceSource: "同花顺投资账本", pricedAt: read }
          : { status: "unvalued", reason: verified ? "同花顺缺少可核对的现价或市值" : "同花顺持仓明细未通过核对，未用于估值" },
        quoteEvidence: {
          session: "unknown", quotedAt: null, observedAt: read,
          freshness: verified && !effectiveIssue ? "current" : "retained", delivery: "unknown",
          provider: { name: "同花顺", tradeStatus: null },
        },
      })),
    },
  };
}
