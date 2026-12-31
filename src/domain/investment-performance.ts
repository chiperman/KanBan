import { isIsoInstant } from "@/shared/guards";
import { decimalCompare } from "@/domain/decimal";
import { convertCurrencyAmount, latestReportingRates, longbridgeReferenceRates, type ReportingCurrency } from "@/domain/valuation";
import type { AssetExchangeRate, AssetSnapshot } from "@/domain/assets";
import type { InvestmentCashflow, InvestmentCashflowCurrency, InvestmentCashflowInput } from "@/domain/investment-cashflows";

// 只用所查日的汇率。当天另与本机最新观察按货币对择新，历史不借用今天的报价。
export function bookConversion(
  currency: ReportingCurrency, history: Record<string, AssetExchangeRate[]>, today: string, live: AssetExchangeRate[],
) {
  const current = latestReportingRates([...live, ...(history[today] ?? [])]);
  return (amount: string, native: string, day: string) =>
    convertCurrencyAmount(amount, native, currency, day === today ? current : history[day] ?? []);
}

export type InvestmentCashflowRateSource = {
  kind: string;
  snapshot: Pick<AssetSnapshot, "exchangeRates">;
};

export interface InvestmentCashflowValuation {
  amounts: Record<InvestmentCashflowCurrency, string | null>;
  exchangeRates: AssetExchangeRate[];
}

export interface PortfolioObservation {
  amount: string;
  complete: boolean;
  observedAt: string;
}

const SUPPORTED_CURRENCIES = new Set<InvestmentCashflowCurrency>([
  "USD",
  "CNY",
  "HKD",
]);

function assertPositiveDecimal(value: string, label: string): void {
  if (!/^(?:0|[1-9]\d{0,17})(?:\.\d{1,8})?$/.test(value)) {
    throw new Error(`${label}格式无效`);
  }
  if (decimalCompare(value, "0") <= 0) throw new Error(`${label}必须大于零`);
}

export function normalizeInvestmentCashflowInput(
  input: InvestmentCashflowInput,
): InvestmentCashflowInput {
  if (
    input.kind !== "initial-investment" &&
    input.kind !== "external-deposit" &&
    input.kind !== "external-withdrawal"
  ) {
    throw new Error("资金类型无效");
  }
  if (!SUPPORTED_CURRENCIES.has(input.currency)) {
    throw new Error("资金币种仅支持 USD、CNY 或 HKD");
  }
  assertPositiveDecimal(input.amount, "资金金额");
  if (!isIsoInstant(input.occurredAt)) throw new Error("资金发生时间必须是有效 ISO 时间");
  const occurredAt = new Date(input.occurredAt).toISOString();
  if (
    input.note !== null &&
    (typeof input.note !== "string" ||
      input.note.length > 500 ||
      /[\u0000-\u001f\u007f]/.test(input.note))
  ) {
    throw new Error("资金备注格式无效");
  }
  return {
    ...input,
    occurredAt,
    amount: input.amount,
    note: input.note === null ? null : input.note.trim() || null,
  };
}

export function valueInvestmentCashflow(
  input: InvestmentCashflowInput,
  rateSources: InvestmentCashflowRateSource[],
): InvestmentCashflowValuation {
  const normalized = normalizeInvestmentCashflowInput(input);
  const exchangeRates = longbridgeReferenceRates(rateSources);
  const amounts = (["USD", "CNY", "HKD"] as const).reduce(
    (current, currency) => {
      current[currency] = convertCurrencyAmount(
        normalized.amount,
        normalized.currency,
        currency,
        exchangeRates,
      );
      return current;
    },
    {} as Record<InvestmentCashflowCurrency, string | null>,
  );
  return { amounts, exchangeRates };
}

export function assertInvestmentCashflowSequence(
  cashflows: InvestmentCashflow[],
): void {
  const initials = cashflows.filter(
    ({ kind }) => kind === "initial-investment",
  );
  if (initials.length > 1) throw new Error("初始投入只能保留一条");
  const initial = initials[0];
  if (!initial) return;
  const initialAt = new Date(initial.occurredAt).valueOf();
  if (
    cashflows.some(
      (cashflow) =>
        cashflow.id !== initial.id &&
        new Date(cashflow.occurredAt).valueOf() < initialAt,
    )
  ) {
    throw new Error("初始投入必须是最早的资金记录");
  }
}
