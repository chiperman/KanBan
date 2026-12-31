import { includedInPortfolio } from "./account-portfolio";
import type { WorkbenchSource } from "./asset-sources";
import type { TzzbAccount } from "@/shared/tzzb-assets";
import type { TzzbStatus } from "@/shared/tzzb-preview";
import { buildTotalValuation, type ReportingCurrency } from "./valuation";

export function localAccountAmount(account: TzzbAccount, today: string) {
  const b = account.balance;
  if (account.issue || !b?.confirmed || b.partial || b.date?.slice(0, 10) !== today ||
      !b.currency || b.total === null) return null;
  return { amount: b.total, currency: b.currency };
}

export function localScopeLabel(account: TzzbAccount, today: string) {
  if (!account.portfolio) return "待选择是否计入";
  if (!account.portfolio.included) return "未计入总资产";
  return localAccountAmount(account, today) ? "已计入总资产" : "已选择计入，估值待核对";
}

// Only project local balances into the current view. Never send these rows to a
// collector, a history writer or a ledger, or add holdings to the source total.
export function currentPortfolio(sources: WorkbenchSource[], status: TzzbStatus | null, today: string, visible: boolean) {
  const accounts = sources.filter(includedInPortfolio);
  const unavailable = new Set<string>();
  const local = status?.assets?.accounts ?? [];
  local.forEach((account, index) => {
    if (!account.portfolio?.included) return;
    const id = "tzzb:" + account.key;
    const total = localAccountAmount(account, today);
    if (!total || !account.balance) {
      unavailable.add(id);
      return;
    }
    const syncedAt = new Date(account.balance.readAt).toISOString();
    const stale = !!status?.paused || !!status?.issue || !!status?.assets?.issue;
    accounts.push({
      id, kind: "plugin:tzzb", accountId: account.key, portfolio: account.portfolio,
      label: visible && account.name || account.kind + " " + (index + 1),
      snapshot: { syncedAt, total, exchangeRates: [], holdings: [] },
      sync: { status: stale ? "expired" : "current", lastSuccessfulAt: syncedAt, lastAttemptAt: syncedAt, error: null },
    });
  });
  function value(currency: ReportingCurrency, ids?: Set<string>) {
    const subset = ids ? accounts.filter(source => ids.has(source.id)) : accounts;
    const result = buildTotalValuation(subset, currency, "source", sources);
    return Array.from(unavailable).some(id => !ids || ids.has(id))
      ? { ...result, incomplete: true, amount: null } : result;
  }
  return { accounts, value, unavailable };
}
