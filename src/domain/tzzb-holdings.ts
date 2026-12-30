import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import type { WorkbenchSource } from "@/domain/asset-sources";
import { mainlandQuoteSymbol } from "@/domain/longbridge-symbols";
import { sourceInvestmentBookId } from "@/domain/source-investment-book";
import type { TzzbSnapshot } from "@/shared/tzzb-preview";

// The view and quote stream must select the same unique manual account.
export function tzzbTarget(sources: WorkbenchSource[]) {
  const candidates = sources.filter(source => sourceInvestmentBookId(source) === "a-shares");
  const [source] = candidates;
  return candidates.length === 1 && source.kind === "manual" && source.lifecycle !== "disconnected" &&
    assetSourceDisplayName(source).normalize("NFKC").replace(/\s/g, "").toUpperCase() === "A股" ? source : null;
}

export function tzzbExpiresAt(snapshot: TzzbSnapshot) {
  return snapshot.syncedAt ? Date.parse(shanghaiDay(new Date(snapshot.syncedAt)) + "T00:00:00+08:00") + 86_400_000 : 0;
}

export function tzzbPriorDay(snapshot: TzzbSnapshot, readAt?: number | null) {
  return !!snapshot.syncedAt && Math.max(Date.now(), readAt ?? 0) >= tzzbExpiresAt(snapshot);
}

export function tzzbQuoteSymbols(snapshot: TzzbSnapshot) {
  if (!snapshot.syncedAt || tzzbPriorDay(snapshot) || snapshot.holdingsCheck.status !== "verified") return [];
  return [...new Set(snapshot.holdings.map(row => mainlandQuoteSymbol(row.code)).filter(code => code !== null))];
}
