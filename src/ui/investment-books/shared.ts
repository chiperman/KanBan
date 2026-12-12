import type { WorkbenchSource } from "@/domain/asset-sources";
import { formatAssetAmount } from "@/ui/asset-price-display";

export type InvestmentBookSource = WorkbenchSource;
export const labels = {
  opening: "期初本金",
  deposit: "入金",
  withdrawal: "出金",
  valuation: "资产金额",
};
export function bookMoney(value: string): string {
  return formatAssetAmount(value);
}
