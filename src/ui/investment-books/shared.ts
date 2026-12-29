import type { WorkbenchSource } from "@/domain/asset-sources";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { legacyFundingKind, type BookRecord } from "@/domain/investment-books";
import type { InvestmentCashflow } from "@/domain/investment-cashflows";
import type { InvestmentPeriod, Period } from "@/domain/investment-periods";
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
// 收益页和助手回执使用同一份缺口说明，避免把内部原因码当成回答。
export function periodIssueReason(row: InvestmentPeriod["rows"][number], period: Period) {
  const name = row.book.name;
  switch (row.issue) {
    case "unassigned": return "旧资金归属待确认";
    case "funding-rate": return name + "缺少结单汇率";
    case "opening": return name + "未设置期初本金";
    case "before-opening": return "区间起点早于" + name + "期初本金日";
    case "valuation": {
      const dates = [];
      if (row.openingBalance === null) dates.push(period.start);
      if (row.total === null && !dates.includes(period.end)) dates.push(period.end);
      return name + "缺少 " + dates.join(" 和 ") + " 的估值";
    }
    case null: return null;
  }
}

export function bookMoney(value: string): string {
  return formatAssetAmount(value);
}
