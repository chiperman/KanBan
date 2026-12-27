import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import type { WorkbenchSource } from "@/domain/asset-sources";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { sourceInvestmentBookId } from "@/domain/source-investment-book";
import { previewIssues, type TzzbSnapshot, type TzzbStatus } from "@/shared/tzzb-preview";

export type LocalTzzbSource = WorkbenchSource & { kind: "plugin:tzzb"; displayName: "同花顺"; tzzb: TzzbSnapshot };

export function isLocalTzzbSource(source: WorkbenchSource): source is LocalTzzbSource {
  return source.kind === "plugin:tzzb" && "tzzb" in source;
}

// A fresh MCP response may still contain a prior day's broker balances.
export function tzzbPriorDay(snapshot: TzzbSnapshot, readAt?: number | null) {
  return !!snapshot.syncedAt && !!readAt && shanghaiDay(new Date(snapshot.syncedAt)) < shanghaiDay(new Date(readAt));
}

// Only the designated manual A-share balance may be replaced. Never append
// a second account, guess between accounts, or change any stored identity.
export function tzzbTarget(sources: WorkbenchSource[]) {
  const candidates = sources.filter(source => sourceInvestmentBookId(source) === "a-shares");
  const [source] = candidates;
  return candidates.length === 1 && source.kind === "manual" && source.lifecycle !== "disconnected" &&
    assetSourceDisplayName(source).normalize("NFKC").replace(/\s/g, "").toUpperCase() === "A股" ? source : null;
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
