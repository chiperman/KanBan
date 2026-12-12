import {
  decimalAdd,
  decimalCompare,
  decimalDivide,
  decimalMultiply,
  decimalSubtract,
} from "@/domain/decimal";
import { convertCurrencyAmount } from "@/domain/valuation";
import type { AssetExchangeRate, AssetSnapshot } from "@/domain/assets";
import type { InvestmentCashflow, InvestmentCashflowCurrency, InvestmentCashflowInput } from "@/domain/investment-cashflows";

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

export interface InvestmentPerformanceAnalysis {
  current: {
    cumulativeNetInvestment: string | null;
    investmentProfit: string | null;
  };
  interval: {
    assetChange: string | null;
    netExternalCashflow: string | null;
    investmentProfit: string | null;
    investmentProfitRatio: string | null;
  };
}

const SUPPORTED_CURRENCIES = new Set<InvestmentCashflowCurrency>([
  "USD",
  "CNY",
  "HKD",
]);

const LONG_BRIDGE_PAIRS: ReadonlyArray<
  readonly ["USD", "CNY" | "HKD"]
> = [
  ["USD", "CNY"],
  ["USD", "HKD"],
];

function asDate(value: string, label: string): Date {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.valueOf())) throw new Error(`${label}必须是有效 ISO 时间`);
  return parsed;
}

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
  const occurredAt = asDate(input.occurredAt, "资金发生时间").toISOString();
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

function validRate(rate: AssetExchangeRate): boolean {
  return (
    typeof rate.source === "string" &&
    rate.source.trim().length > 0 &&
    typeof rate.observedAt === "string" &&
    !Number.isNaN(new Date(rate.observedAt).valueOf()) &&
    /^\d+(?:\.\d+)?$/.test(rate.rate) &&
    decimalCompare(rate.rate, "0") > 0
  );
}

function rateMatchesPair(
  rate: AssetExchangeRate,
  baseCurrency: string,
  quoteCurrency: string,
): boolean {
  return (
    (rate.baseCurrency === baseCurrency && rate.quoteCurrency === quoteCurrency) ||
    (rate.baseCurrency === quoteCurrency && rate.quoteCurrency === baseCurrency)
  );
}

/**
 * 全局本金账本只使用长桥来源产生的 USD/CNY、USD/HKD 参考汇率；
 * 不因为其他平台也返回汇率而改变历史资金的计价证据。
 */
export function longbridgeReferenceRates(
  sources: InvestmentCashflowRateSource[],
): AssetExchangeRate[] {
  const available = sources
    .filter((source) => source.kind === "longbridge")
    .flatMap((source) => source.snapshot.exchangeRates)
    .filter(validRate);
  return LONG_BRIDGE_PAIRS.flatMap(([baseCurrency, quoteCurrency]) => {
    const matches = available
      .filter((rate) => rateMatchesPair(rate, baseCurrency, quoteCurrency))
      .toSorted((left, right) =>
        right.observedAt.localeCompare(left.observedAt),
      );
    return matches[0] === undefined ? [] : [matches[0]];
  });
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

function signedCashflowAmount(
  cashflow: InvestmentCashflow,
  currency: InvestmentCashflowCurrency,
): string | null {
  const amount = cashflow.amounts[currency];
  if (amount === null) return null;
  return cashflow.kind === "external-withdrawal" ? `-${amount}` : amount;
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

/** 当前摘要以 USD 为计算基准，展示时折算；不修改历史账本与区间收益。 */
export function analyzeCurrentInvestmentPerformance(input: {
  currency: InvestmentCashflowCurrency;
  asOf: string;
  currentUsdTotal: PortfolioObservation | null;
  cashflows: InvestmentCashflow[];
  exchangeRates: AssetExchangeRate[];
}): InvestmentPerformanceAnalysis["current"] {
  const { current } = analyzeInvestmentPerformance({
    currency: "USD",
    asOf: input.asOf,
    currentTotal: input.currentUsdTotal,
    cashflows: input.cashflows,
    interval: null,
  });
  const convert = (amount: string | null) => amount === null
    ? null
    : convertCurrencyAmount(amount, "USD", input.currency, input.exchangeRates);
  return {
    cumulativeNetInvestment: convert(current.cumulativeNetInvestment),
    investmentProfit: convert(current.investmentProfit),
  };
}

function cumulativeInvestment(
  cashflows: InvestmentCashflow[],
  currency: InvestmentCashflowCurrency,
  asOf: number,
) {
  let hasInitial = false;
  const amounts: string[] = [];
  for (const flow of cashflows) {
    if (!(Date.parse(flow.occurredAt) <= asOf)) continue;
    const amount = signedCashflowAmount(flow, currency);
    if (amount === null) return null;
    if (flow.kind === "initial-investment") hasInitial = true;
    amounts.push(amount);
  }
  return hasInitial ? decimalAdd(...amounts) : null;
}

export function analyzeInvestmentPerformance(input: {
  currency: InvestmentCashflowCurrency;
  asOf: string;
  currentTotal: PortfolioObservation | null;
  cashflows: InvestmentCashflow[];
  interval: { start: PortfolioObservation; end: PortfolioObservation } | null;
}): InvestmentPerformanceAnalysis {
  const asOf = asDate(input.asOf, "分析截止时间").valueOf();
  const { currentTotal, interval, cashflows, currency } = input;
  const cumulativeNetInvestment = cumulativeInvestment(cashflows, currency, asOf);
  const investmentProfit = currentTotal?.complete && Date.parse(currentTotal.observedAt) <= asOf &&
    cumulativeNetInvestment !== null
    ? decimalSubtract(currentTotal.amount, cumulativeNetInvestment)
    : null;
  return {
    current: { cumulativeNetInvestment, investmentProfit },
    interval: intervalPerformance(interval, cashflows, currency),
  };
}

function intervalPerformance(
  interval: { start: PortfolioObservation; end: PortfolioObservation } | null,
  cashflows: InvestmentCashflow[],
  currency: InvestmentCashflowCurrency,
): InvestmentPerformanceAnalysis["interval"] {
  const unavailable = {
    assetChange: null,
    netExternalCashflow: null,
    investmentProfit: null,
    investmentProfitRatio: null,
  };
  if (!interval?.start.complete || !interval.end.complete) return unavailable;
  const start = Date.parse(interval.start.observedAt);
  const end = Date.parse(interval.end.observedAt);
  if (!(end > start)) return unavailable;

  const assetChange = decimalSubtract(interval.end.amount, interval.start.amount);
  const amounts: string[] = [];
  let weightedCashflow = "0";
  for (const flow of cashflows) {
    const at = Date.parse(flow.occurredAt);
    if (!(at > start && at <= end)) continue;
    const amount = signedCashflowAmount(flow, currency);
    if (amount === null) return { ...unavailable, assetChange };
    amounts.push(amount);
    const weight = decimalDivide(String(end - at), String(end - start));
    weightedCashflow = decimalAdd(weightedCashflow, decimalMultiply(amount, weight));
  }
  const netExternalCashflow = decimalAdd(...amounts);
  const investmentProfit = decimalSubtract(assetChange, netExternalCashflow);
  const denominator = decimalAdd(interval.start.amount, weightedCashflow);
  return {
    assetChange,
    netExternalCashflow,
    investmentProfit,
    investmentProfitRatio: decimalCompare(denominator, "0") > 0
      ? decimalDivide(investmentProfit, denominator) : null,
  };
}
