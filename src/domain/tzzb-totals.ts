import { decimalAdd } from "./decimal";
import type { TzzbAssets } from "@/shared/tzzb-assets";

export function tzzbTotals(assets: TzzbAssets, today: string) {
  if (assets.issue || assets.accounts.length < 2) return null;
  const totals = new Map<string, string>();
  for (const { issue, balance } of assets.accounts) {
    const day = balance?.date?.slice(0, 10);
    if (issue || day !== today || !balance?.confirmed || balance.partial || !balance.currency || balance.total === null) return null;
    const { total, currency } = balance;
    totals.set(currency, decimalAdd(totals.get(currency) ?? "0", total));
  }
  return totals;
}
