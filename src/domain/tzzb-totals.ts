import { localAccountAmount } from "./current-portfolio";
import { decimalAdd } from "./decimal";
import type { TzzbAssets } from "@/shared/tzzb-assets";

export function tzzbTotals(assets: TzzbAssets, today: string) {
  if (assets.issue || assets.accounts.length < 2) return null;
  const totals = new Map<string, string>();
  for (const account of assets.accounts) {
    const value = localAccountAmount(account, today);
    if (!value) return null;
    const { amount: total, currency } = value;
    totals.set(currency, decimalAdd(totals.get(currency) ?? "0", total));
  }
  return totals;
}
