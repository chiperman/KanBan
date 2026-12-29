import {
  decimalAdd,
  decimalCompare,
  decimalDivide,
  decimalMultiply,
  decimalAllocateRounded,
} from "@/domain/decimal";
import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import {
  activeSourceHoldings,
  includedAssetKeySet,
  portfolioSourceTotal,
  unrecognizedEvmTokenCandidates,
} from "@/domain/evm-token-preferences";
import { hasManualAssetRecord } from "@/domain/manual-asset-records";
import { isIsoInstant } from "@/shared/guards";
import type { DailyAssetSourceSnapshot } from "@/domain/asset-history";
import type { AssetExchangeRate, AssetHolding, AssetMoney, AssetSnapshot } from "@/domain/assets";
import type { AssetSourceSummary } from "@/domain/asset-sources";

export type ValuationSource = Pick<
  AssetSourceSummary,
  | "id"
  | "kind"
  | "investmentBookId"
  | "label"
  | "displayName"
  | "snapshot"
  | "sync"
  | "ignoredAssetKeys"
  | "includedAssetKeys"
  | "hasManualRecord"
  | "manualAssetClass"
>;

export type ReportingCurrency = "USD" | "CNY" | "HKD";
export type DistributionDimension = "class" | "source" | "currency";

export interface ValuationGroup {
  key: string;
  label: string;
  amount: string;
}

export interface ValuationReconciliationIssue {
  kind: "mismatch" | "quote-unavailable";
  sourceId: string;
  sourceLabel: string;
  amount: string | null;
  unvaluedCount: number;
  quoteUnavailableCount: number;
}

export interface ValuationCoverageIssue {
  sourceId: string;
  sourceLabel: string;
  status: "partial" | "unknown";
}

export interface TotalValuation {
  amount: string | null;
  currency: ReportingCurrency;
  incomplete: boolean;
  missingConversion: boolean;
  unvaluedCount: number;
  expiredCount: number;
  conversion: AssetExchangeRate | null;
  exchangeRateObservations: AssetExchangeRate[];
  groups: ValuationGroup[];
  coverageIssues: ValuationCoverageIssue[];
  reconciliationIssues: ValuationReconciliationIssue[];
  aggregateOnlySourceCount: number;
}

export interface RawAssetPosition {
  symbol: string;
  name: string;
  quantity: string;
  currency: string;
  assetClass: AssetHolding["assetClass"];
  currentPrice: AssetMoney | null;
  priceSource?: string;
  pricedAt?: string;
  unvaluedReason?: string;
  costPrice: string | null;
  platformProfit: string | null;
  changePercent: string | null;
}

/** 汇总可用于统一展示的汇率，保持长桥账户的 USD 观察优先。 */
export function reportingExchangeRatesForSources(
  sources: Array<{
    kind: AssetSourceSummary["kind"];
    hasManualRecord?: boolean;
    snapshot: Pick<AssetSnapshot, "exchangeRates">;
  }>,
): AssetExchangeRate[] {
  const recordedSources = sources.filter(hasManualAssetRecord);
  return [
    ...recordedSources.flatMap((source) =>
      source.kind === "longbridge" ? source.snapshot.exchangeRates : []
    ),
    ...recordedSources.flatMap((source) => source.snapshot.exchangeRates),
  ];
}

const REPORTING_QUOTES = ["CNY", "HKD"] as const;

function reportingQuote(rate: AssetExchangeRate) {
  return REPORTING_QUOTES.find(currency =>
    (rate.baseCurrency === "USD" && rate.quoteCurrency === currency) ||
    (rate.quoteCurrency === "USD" && rate.baseCurrency === currency));
}

export function longbridgeReferenceRates(
  sources: readonly { kind: string; snapshot: Pick<AssetSnapshot, "exchangeRates"> }[],
): AssetExchangeRate[] {
  return latestReportingRates(sources.flatMap(source =>
    source.kind === "longbridge" ? source.snapshot.exchangeRates : []));
}

/** 同一货币对的正反向报价按观测时间共同择新，保留原始方向用于换算。 */
export function latestReportingRates(rates: readonly AssetExchangeRate[] = []): AssetExchangeRate[] {
  const latest = new Map<string, AssetExchangeRate>();
  for (const rate of rates) {
    const currency = reportingQuote(rate);
    if (!currency || typeof rate.source !== "string" || !rate.source.trim() ||
        !isIsoInstant(rate.observedAt) || typeof rate.rate !== "string" ||
        !/^\d+(?:\.\d+)?$/.test(rate.rate) || decimalCompare(rate.rate, "0") <= 0) continue;
    const previous = latest.get(currency);
    if (!previous || Date.parse(rate.observedAt) > Date.parse(previous.observedAt)) {
      latest.set(currency, rate);
    }
  }
  return REPORTING_QUOTES.flatMap(currency => latest.get(currency) ?? []);
}

/** 当前日合并最新参考汇率，历史严格限于相应观测日。 */
export function bookCurrencyConverter(
  currency: ReportingCurrency, history: Record<string, AssetExchangeRate[]>, today: string, live: AssetExchangeRate[],
) {
  const current = latestReportingRates([...live, ...(history[today] ?? [])]);
  return (amount: string, native: string, day: string) =>
    convertCurrencyAmount(amount, native, currency, day === today ? current : history[day] ?? []);
}

export function sourceReportingConversionRates(
  source: {
    snapshot: Pick<AssetSnapshot, "exchangeRates">;
  },
  reportingRates: AssetExchangeRate[],
): AssetExchangeRate[] {
  return [
    ...reportingRates,
    ...source.snapshot.exchangeRates.filter(
      (rate) => !reportingQuote(rate),
    ),
  ];
}

export function compareNullableDecimalDescending(
  left: string | null,
  right: string | null,
): number {
  if (left === null) return right === null ? 0 : 1;
  if (right === null) return -1;
  return decimalCompare(right, left);
}

export function holdingMakesTotalIncomplete(holding: AssetHolding): boolean {
  return (
    holding.valuation.status === "unvalued" ||
    (
      holding.sourceMarketValue === null &&
      holding.valuation.status !== "quote-unavailable"
    )
  );
}

function coverageHasKnownValueGap(
  coverage: NonNullable<AssetSnapshot["coverage"]>,
): boolean {
  return (
    (coverage.status === "unknown" && coverage.totalIsAuthoritative !== true) ||
    coverage.excludedPositiveAccounts.length > 0
  );
}

function rateFor(
  rates: AssetExchangeRate[],
  from: string,
  to: string,
): { rate: AssetExchangeRate; inverse: boolean } | null {
  const direct = rates.find(
    (rate) => rate.baseCurrency === from && rate.quoteCurrency === to,
  );
  if (direct) return { rate: direct, inverse: false };
  const inverse = rates.find(
    (rate) => rate.baseCurrency === to && rate.quoteCurrency === from,
  );
  return inverse ? { rate: inverse, inverse: true } : null;
}

function convertDirect(
  amount: string,
  from: string,
  to: string,
  rates: AssetExchangeRate[],
): string | null {
  if (from === to) return amount;
  const observation = rateFor(rates, from, to);
  if (!observation) return null;
  return observation.inverse
    ? decimalDivide(amount, observation.rate.rate)
    : decimalMultiply(amount, observation.rate.rate);
}

/**
 * 使用来源原生汇率换算金额；当直接汇率缺失时，只允许经 USD 的两段可靠换算。
 * 展示币种的 USD/CNY/HKD 汇率由调用方放在 rates 首位，以保持长桥账户汇率优先。
 */
export function convertCurrencyAmount(
  amount: string,
  from: string,
  to: string,
  rates: AssetExchangeRate[],
): string | null {
  const direct = convertDirect(amount, from, to, rates);
  if (direct !== null || from === "USD" || to === "USD") return direct;
  const inUsd = convertDirect(amount, from, "USD", rates);
  return inUsd === null
    ? null
    : convertDirect(inUsd, "USD", to, rates);
}

/** 从来源原始数量、价格及显式汇率生成快照，未估值项不按零计入总额。 */
export function buildSnapshotFromPositions(input: {
  positions: RawAssetPosition[];
  sourceCurrency: string;
  exchangeRates: AssetExchangeRate[];
  syncedAt: string;
  adjustment?: string;
}): AssetSnapshot {
  let total = input.adjustment ?? "0";
  const holdings: AssetHolding[] = input.positions.map((position) => {
    const {
      priceSource,
      pricedAt,
      unvaluedReason,
      ...holding
    } = position;
    if (position.currentPrice === null) {
      return {
        ...holding,
        currentPrice: null,
        marketValue: null,
        sourceMarketValue: null,
        valuation: {
          status: "unvalued",
          reason: unvaluedReason ?? "来源没有可靠价格",
        },
      };
    }
    const marketValue = decimalMultiply(
      position.quantity,
      position.currentPrice.amount,
    );
    const sourceAmount = convertCurrencyAmount(
      marketValue,
      position.currentPrice.currency,
      input.sourceCurrency,
      input.exchangeRates,
    );
    if (sourceAmount === null) {
      return {
        ...holding,
        marketValue,
        sourceMarketValue: null,
        valuation: {
          status: "unvalued",
          reason:
            unvaluedReason ??
            `缺少 ${position.currentPrice.currency}/${input.sourceCurrency} 显式汇率`,
        },
      };
    }
    total = decimalAdd(total, sourceAmount);
    return {
      ...holding,
      marketValue,
      sourceMarketValue: {
        amount: sourceAmount,
        currency: input.sourceCurrency,
      },
      valuation: {
        status: "valued",
        priceSource: priceSource ?? "来源原生行情",
        pricedAt: pricedAt ?? input.syncedAt,
      },
    };
  });
  return {
    total: { amount: total, currency: input.sourceCurrency },
    holdings,
    exchangeRates: input.exchangeRates,
    syncedAt: input.syncedAt,
  };
}

function addGroup(groups: Map<string, ValuationGroup>, key: string, label: string, amount: string) {
  const current = groups.get(key);
  groups.set(key, {
    key,
    label,
    amount: decimalAdd(current?.amount ?? "0", amount),
  });
}

const classLabels = {
  securities: "证券",
  crypto: "加密资产",
  cash: "现金",
  other: "其他投资资产",
  unclassified: "待分类",
};
const classOrder = Object.keys(classLabels);

export function reportingRateObservations(reportingRates: AssetExchangeRate[]): AssetExchangeRate[] {
  return REPORTING_QUOTES.flatMap(quoteCurrency => {
    const observation = rateFor(reportingRates, "USD", quoteCurrency);
    if (!observation) return [];
    const { rate, inverse } = observation;
    return [{
      ...rate,
      baseCurrency: "USD",
      quoteCurrency,
      rate: inverse ? decimalDivide("1", rate.rate) : rate.rate,
    }];
  });
}

export function sourceValuationInputs(source: ValuationSource, reportingRates: AssetExchangeRate[]) {
  const holdings = activeSourceHoldings(source);
  const { coverage } = source.snapshot;
  const gap = coverage && coverage.status !== "complete" && coverageHasKnownValueGap(coverage)
    ? coverage.status : null;
  let unvaluedCount = 0;
  if (!coverage?.totalIsAuthoritative) {
    for (const holding of holdings) {
      if (holdingMakesTotalIncomplete(holding)) unvaluedCount++;
    }
    if (source.includedAssetKeys?.length) {
      const included = includedAssetKeySet(source);
      const active = new Set(holdings.map(holding => holding.sourceAsset));
      for (const { sourceAsset } of unrecognizedEvmTokenCandidates(source)) {
        if (included.has(sourceAsset) && !active.has(sourceAsset)) unvaluedCount++;
      }
    }
  }
  const rates = sourceReportingConversionRates(source, reportingRates);
  const total = portfolioSourceTotal(source);
  const amountIn = (currency: ReportingCurrency, conversionRates = rates) =>
    convertCurrencyAmount(total.amount, total.currency, currency, conversionRates);
  const hasValueGap = gap !== null || unvaluedCount > 0;
  return { holdings, rates, gap, unvaluedCount, hasValueGap, amountIn };
}

export function valueSourceSnapshot(source: ValuationSource, reportingRates: AssetExchangeRate[]) {
  const { holdings, hasValueGap, amountIn } = sourceValuationInputs(source, reportingRates);
  const amount = (currency: ReportingCurrency) => {
    const value = amountIn(currency);
    return value === null ? null : decimalAdd(value);
  };
  return {
    holdings,
    hasValueGap,
    total: { USD: amount("USD"), CNY: amount("CNY"), HKD: amount("HKD") },
  };
}

export function matchingRecordTotals(
  record: { currency: ReportingCurrency; amount: string | null },
  total: DailyAssetSourceSnapshot["total"] | undefined,
) {
  const native = total?.[record.currency];
  return native != null && record.amount != null && decimalCompare(native, record.amount) === 0
    ? total : undefined;
}

export function historicalRecordTotals(
  record: { currency: ReportingCurrency; amount: string | null },
  rates: AssetExchangeRate[] | undefined | (() => AssetExchangeRate[] | undefined),
  previous?: DailyAssetSourceSnapshot["total"],
) {
  const matched = matchingRecordTotals(record, previous);
  let selected: AssetExchangeRate[] | undefined;
  function amount(currency: ReportingCurrency) {
    if (matched?.[currency] != null) return matched[currency];
    if (record.amount === null || record.currency === currency) return record.amount;
    selected ??= latestReportingRates(typeof rates === "function" ? rates() : rates);
    return convertCurrencyAmount(record.amount, record.currency, currency, selected);
  }
  return { USD: amount("USD"), CNY: amount("CNY"), HKD: amount("HKD") };
}

export function sumAvailableSourceTotals(sources: { total: Partial<Record<ReportingCurrency, string | null>> }[]) {
  const sum = (currency: ReportingCurrency) => {
    const values = sources.flatMap(source => source.total[currency] ?? []);
    return values.length > 0 ? decimalAdd(...values) : null;
  };
  return { USD: sum("USD"), CNY: sum("CNY"), HKD: sum("HKD") };
}

export function buildTotalValuation(
  sources: ValuationSource[],
  currency: ReportingCurrency,
  dimension: DistributionDimension,
  rateSources: ValuationSource[] = sources,
): TotalValuation {
  const reportingRates = longbridgeReferenceRates(rateSources);
  const exchangeRateObservations = reportingRateObservations(reportingRates);
  const conversion = exchangeRateObservations.find(rate => rate.quoteCurrency === currency) ?? null;
  let totalInReportingCurrency: string | null = null;
  let missingConversion = false;
  let unvaluedCount = 0;
  let expiredCount = 0;
  let aggregateOnlySourceCount = 0;
  const grouped = new Map<string, ValuationGroup>();
  const coverageIssues: ValuationCoverageIssue[] = [];
  const reconciliationIssues: ValuationReconciliationIssue[] = [];

  for (const source of sources) {
    if (!hasManualAssetRecord(source)) continue;
    const { holdings, rates, gap, unvaluedCount: missing, amountIn } = sourceValuationInputs(source, reportingRates);
    if (source.sync.status === "expired") expiredCount++;
    if (source.snapshot.coverage?.products.some(({ capability, freshness }) =>
      capability === "aggregate-only" && freshness === "current")) {
      aggregateOnlySourceCount++;
    }
    if (gap) {
      coverageIssues.push({ sourceId: source.id, sourceLabel: assetSourceDisplayName(source), status: gap });
    }
    unvaluedCount += missing;
    const total = amountIn(currency);
    if (total === null) missingConversion = true;
    else totalInReportingCurrency = decimalAdd(totalInReportingCurrency ?? "0", total);

    let quoteUnavailableCount = 0;
    for (const holding of holdings) {
      if (holding.valuation.status === "quote-unavailable") quoteUnavailableCount++;
      if (dimension === "source" || source.kind === "manual" || !holding.sourceMarketValue) continue;
      const value = holding.sourceMarketValue;
      const amount = convertCurrencyAmount(value.amount, value.currency, currency, rates);
      if (amount === null) continue;
      if (dimension === "class") {
        addGroup(grouped, holding.assetClass, classLabels[holding.assetClass], amount);
      } else {
        addGroup(grouped, holding.currency, holding.currency, amount);
      }
    }
    if (quoteUnavailableCount > 0) {
      reconciliationIssues.push({
        kind: "quote-unavailable",
        sourceId: source.id,
        sourceLabel: assetSourceDisplayName(source),
        amount: null,
        unvaluedCount: 0,
        quoteUnavailableCount,
      });
    }
    if (total === null) continue;
    if (dimension === "source") {
      addGroup(grouped, source.id, assetSourceDisplayName(source), total);
    } else if (source.kind === "manual") {
      if (dimension === "class") {
        const key = source.manualAssetClass ?? "unclassified";
        addGroup(grouped, key, classLabels[key], total);
      } else {
        const key = source.snapshot.total.currency;
        addGroup(grouped, key, key, total);
      }
    }
  }

  const groups = [...grouped.values()];
  if (dimension === "class") {
    groups.sort((a, b) => classOrder.indexOf(a.key) - classOrder.indexOf(b.key));
  }
  const amounts = decimalAllocateRounded(groups.map(group => group.amount), 2);
  groups.forEach((group, index) => {
    group.amount = amounts[index];
  });
  groups.sort((left, right) => decimalCompare(right.amount, left.amount));
  return {
    amount: totalInReportingCurrency,
    currency,
    missingConversion,
    incomplete: missingConversion || coverageIssues.length > 0 || unvaluedCount > 0,
    unvaluedCount,
    expiredCount,
    conversion,
    exchangeRateObservations,
    groups,
    coverageIssues,
    reconciliationIssues,
    aggregateOnlySourceCount,
  };
}
