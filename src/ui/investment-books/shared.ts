import type { WorkbenchSource } from "@/domain/asset-sources";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { legacyFundingKind, type BookRecord } from "@/domain/investment-books";
import type { InvestmentCashflow } from "@/domain/investment-cashflows";
import { formatAssetAmount } from "@/ui/asset-price-display";

export type InvestmentBookSource = WorkbenchSource;
export const labels = {
  opening: "期初本金",
  deposit: "入金",
  withdrawal: "出金",
  valuation: "资产金额",
};
export function legacyCashflowLabel(flow: InvestmentCashflow) {
  return `${shanghaiDay(flow.occurredAt)} ${labels[legacyFundingKind(flow.kind)]}`;
}
export function fundingRecordBasis(row: BookRecord, currency: BookRecord["currency"]) {
  if (row.origin === "statement") return row.currency === currency ? "长桥结单" : "长桥结单，待补当日汇率";
  return row.origin === "import" ? "导入历史" : row.origin === "legacy" ? "旧资金原件" : "手动记录";
}
export function bookMoney(value: string): string {
  return formatAssetAmount(value);
}
