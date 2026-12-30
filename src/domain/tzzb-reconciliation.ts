import { decimalAdd, decimalCompare, decimalMultiply, decimalSubtract } from "@/domain/decimal";
import { mainlandQuoteSymbol } from "@/domain/longbridge-symbols";
import type { TzzbHolding, TzzbHoldingsCheck, TzzbHoldingsIssue } from "@/shared/tzzb-preview";

export function reconcileTzzb(holdings: TzzbHolding[], market: string | null, reportedRows: number,
  reportedIssues: Iterable<TzzbHoldingsIssue>): TzzbHoldingsCheck {
  // Never clear an upstream failure. The host can only check rows the plugin retained.
  const issues = new Set(reportedIssues);
  const codes = new Set<string>();
  for (const row of holdings) {
    const key = mainlandQuoteSymbol(row.code) ?? row.code.toUpperCase();
    if (codes.has(key) || decimalCompare(row.quantity, "0") <= 0 || row.value === null) issues.add("invalid-row");
    codes.add(key);
    if (!row.price || decimalCompare(row.price, "0") <= 0 || row.value === null) {
      issues.add("price-value");
      continue;
    }
    const delta = decimalSubtract(decimalMultiply(row.price, row.quantity), row.value);
    if (decimalCompare(delta, "-0.01") < 0 || decimalCompare(delta, "0.01") > 0) issues.add("price-value");
  }
  if (market === null) issues.add("market-missing");
  else if (decimalCompare(decimalAdd(...holdings.map(row => row.value ?? "0")), market) !== 0) issues.add("market-total");
  return { status: issues.size ? "unverified" : "verified", issues: [...issues], reportedRows };
}
