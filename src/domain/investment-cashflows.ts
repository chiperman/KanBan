import { indexScopeChanges, investmentGain, performanceBasis, type ScopeChange } from "./valuation-scope";
import { createTimeWeightedSum, decimalAdd, decimalCompare, decimalDivide, decimalMultiply } from "@/domain/decimal";
import type { SourceInvestmentRecord } from "@/domain/source-investment-records";
import type { AssetExchangeRate } from "@/domain/assets";

export type InvestmentCashflowKind =
  | "initial-investment"
  | "external-deposit"
  | "external-withdrawal";

export type InvestmentCashflowCurrency = "USD" | "CNY" | "HKD";

export interface InvestmentCashflowInput {
  kind: InvestmentCashflowKind;
  /** 资金实际跨越投资范围的 ISO 时间；历史补录不得伪造资产观测。 */
  occurredAt: string;
  amount: string;
  currency: InvestmentCashflowCurrency;
  note: string | null;
}

/**
 * 单所有者组合的本金事实。amounts 仅保存创建或金额相关编辑时可取得的长桥参考汇率换算值；
 * 无可靠长桥观察时对应币种为 null，绝不回退到其他来源或固定汇率。
 */
export interface InvestmentCashflow extends InvestmentCashflowInput {
  id: string;
  amounts: Record<InvestmentCashflowCurrency, string | null>;
  exchangeRates: AssetExchangeRate[];
  createdAt: string;
  updatedAt: string;
}

export type InvestmentCashflowUpdate = Partial<InvestmentCashflowInput>;

export function signedFundingAmount(row: Pick<SourceInvestmentRecord, "kind" | "amount">) {
  return row.kind === "withdrawal" ? `-${row.amount}` : row.amount;
}

export function createDailyCashflowTotals(
  records: readonly Pick<SourceInvestmentRecord, "day" | "kind" | "amount">[],
  startDay: string,
  basis: "opening" | "closing",
) {
  const flows = records
    .filter(row => (row.kind === "deposit" || row.kind === "withdrawal") &&
      (basis === "opening" || row.day > startDay))
    .map(row => ({
      time: Date.parse(row.day),
      amount: signedFundingAmount(row),
    }));
  const totals = createTimeWeightedSum(Date.parse(startDay), flows);
  return (day: string, after?: string) => totals(Date.parse(day), after === undefined ? undefined : Date.parse(after));
}

/** 分子和分母同乘区间时长，避免逐笔截断权重把零本金变成极小的正数。 */
export function modifiedDietzReturn(
  opening: string,
  profit: string,
  flows: ReturnType<ReturnType<typeof createDailyCashflowTotals>>,
  openingDay = false,
) {
  if (flows.span === null) {
    // 期初当天没有可加权的时长。只有正净投入与真实估值相等时才有零收益率。
    return openingDay && decimalCompare(profit, "0") === 0 && decimalCompare(decimalAdd(opening, flows.net), "0") > 0
      ? "0" : null;
  }
  const capital = decimalAdd(decimalMultiply(opening, flows.span), flows.weightedSum);
  return decimalCompare(capital, "0") > 0 ? decimalDivide(decimalMultiply(profit, flows.span), capital) : null;
}

export function createInvestmentPointCalculator(
  opening: { day: string; amount: string },
  records: readonly Pick<SourceInvestmentRecord, "day" | "kind" | "amount">[],
  changes: readonly ScopeChange[] = [],
) {
  const totals = createDailyCashflowTotals(records, opening.day, "opening");
  const scope = indexScopeChanges(changes, opening.day);
  return (day: string, total: string | null) => {
    if (day < opening.day) return { day, total, netInvestment: null, profit: null, returnRatio: null };
    const flows = totals(day);
    const netInvestment = flows.hasFlows ? decimalAdd(opening.amount, flows.net) : opening.amount;
    const adjustment = scope(day);
    const basis = performanceBasis(flows, adjustment);
    const profit = investmentGain(total, netInvestment, adjustment?.net ?? null);
    const returnRatio = profit === null || !basis ? null : modifiedDietzReturn(opening.amount, profit, basis, day === opening.day);
    return { day, total, netInvestment, profit, returnRatio };
  };
}
