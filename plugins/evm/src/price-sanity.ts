import {
  decimalCompare,
  decimalDivide,
  decimalMultiply,
  decimalSubtract,
  decimalToFixed,
} from "@/domain/decimal";
import type { AssetSnapshot, EvmChain } from "@/server/ports";

export interface ReferencePrice {
  price: string;
  quotedAt: string;
  source: string;
}

export interface PriceSanityRule {
  symbol: string;
  referenceSymbol: string;
  referenceCoinGeckoId: string;
  maxDeviationBps: number;
}

const PRICE_SANITY_RULES: Record<EvmChain, readonly PriceSanityRule[]> = {
  bsc: [
    {
      symbol: "XGLD",
      referenceSymbol: "XAUT",
      referenceCoinGeckoId: "tether-gold",
      maxDeviationBps: 500,
    },
  ],
  ethereum: [],
};

export function priceSanityRule(
  chain: EvmChain,
  symbol: string,
): PriceSanityRule | null {
  const normalized = symbol.trim().toUpperCase();
  return PRICE_SANITY_RULES[chain].find(
    (rule) => rule.symbol.toUpperCase() === normalized,
  ) ?? null;
}

function absoluteDifference(left: string, right: string): string {
  return decimalCompare(left, right) >= 0
    ? decimalSubtract(left, right)
    : decimalSubtract(right, left);
}

function deviationExceedsLimit(
  price: string,
  anchor: string,
  maxDeviationBps: number,
): boolean {
  return decimalCompare(
    decimalMultiply(absoluteDifference(price, anchor), "10000"),
    decimalMultiply(anchor, String(maxDeviationBps)),
  ) > 0;
}

function deviationPercent(price: string, anchor: string): string {
  return decimalToFixed(
    decimalMultiply(decimalDivide(absoluteDifference(price, anchor), anchor), "100"),
    2,
  );
}

function usableAnchor(quote: ReferencePrice | null): ReferencePrice | null {
  if (
    !quote ||
    !/^\d+(?:\.\d+)?$/.test(quote.price) ||
    decimalCompare(quote.price, "0") <= 0 ||
    !Number.isFinite(Date.parse(quote.quotedAt))
  ) {
    return null;
  }
  return quote;
}

export function previousReferencePrice(
  snapshot: AssetSnapshot | undefined,
  sourceAsset: string,
): ReferencePrice | null {
  const holding = snapshot?.holdings.find(
    (item) => item.sourceAsset === sourceAsset && item.valuation.status === "valued",
  );
  if (!holding || holding.valuation.status !== "valued" || holding.currentPrice?.currency !== "USD") {
    return null;
  }
  return {
    price: holding.currentPrice.amount,
    quotedAt: holding.valuation.pricedAt,
    source: holding.valuation.priceSource,
  };
}

export interface PriceSanityInput {
  sourceKind: string;
  chain: EvmChain;
  symbol: string;
  quote: ReferencePrice;
  reference: ReferencePrice | null;
  previous: ReferencePrice | null;
}

export interface PriceSanityResult {
  quote: ReferencePrice;
  warning: string | null;
}

export function evaluatePriceSanity(input: PriceSanityInput): PriceSanityResult | null {
  const rule = priceSanityRule(input.chain, input.symbol);
  if (!rule) return null;
  const reference = usableAnchor(input.reference);
  const previous = usableAnchor(input.previous);
  const anchor = reference ?? previous;
  if (!anchor) {
    return {
      quote: input.quote,
      warning: `[${input.sourceKind}] ${rule.symbol} 缺少 ${rule.referenceSymbol} 参考价和上一快照价格，本次未做合理性校验。`,
    };
  }
  if (!deviationExceedsLimit(input.quote.price, anchor.price, rule.maxDeviationBps)) {
    return { quote: input.quote, warning: null };
  }
  const percent = deviationPercent(input.quote.price, anchor.price);
  const limit = `${rule.maxDeviationBps / 100}%`;
  if (reference) {
    return {
      quote: {
        price: reference.price,
        quotedAt: reference.quotedAt,
        source: `CoinGecko ${rule.referenceSymbol}/USD 参考价格（${rule.symbol} 报价偏离 ${percent}%，已校验）`,
      },
      warning: `[${input.sourceKind}] ${rule.symbol} 报价 ${input.quote.price} 偏离 ${rule.referenceSymbol} ${reference.price} 达 ${percent}%（阈值 ${limit}），已改用 ${rule.referenceSymbol} 参考价。`,
    };
  }
  return {
    quote: {
      price: anchor.price,
      quotedAt: anchor.quotedAt,
      source: `上一快照 ${rule.symbol} 价格（${rule.referenceSymbol} 参考价不可用，已校验）`,
    },
    warning: `[${input.sourceKind}] ${rule.symbol} 报价 ${input.quote.price} 偏离上一快照价格 ${anchor.price} 达 ${percent}%（阈值 ${limit}，${rule.referenceSymbol} 参考价不可用），已沿用上一快照价格。`,
  };
}

export interface PriceSanityBatchInput {
  sourceKind: string;
  chain: EvmChain;
  prices: Map<string, ReferencePrice>;
  symbols: ReadonlyMap<string, string>;
  previousSnapshot?: AssetSnapshot;
  signal?: AbortSignal;
  readReferences: (coinIds: string[]) => Promise<Map<string, ReferencePrice>>;
}

export async function guardEvmReferencePrices(
  input: PriceSanityBatchInput,
): Promise<void> {
  const affected: Array<{ sourceAsset: string; symbol: string; rule: PriceSanityRule }> = [];
  for (const [sourceAsset, symbol] of input.symbols) {
    if (!input.prices.has(sourceAsset)) continue;
    const rule = priceSanityRule(input.chain, symbol);
    if (rule) affected.push({ sourceAsset, symbol, rule });
  }
  if (affected.length === 0) return;
  const referenceIds = [
    ...new Set(affected.map(({ rule }) => rule.referenceCoinGeckoId)),
  ];
  let references = new Map<string, ReferencePrice>();
  try {
    references = await input.readReferences(referenceIds);
  } catch (error) {
    if (input.signal?.aborted) throw error;
    console.warn(
      `[${input.sourceKind}] 参考价读取失败：${error instanceof Error ? error.message : "未知错误"}`,
    );
  }
  for (const { sourceAsset, symbol, rule } of affected) {
    const quote = input.prices.get(sourceAsset);
    if (!quote) continue;
    const result = evaluatePriceSanity({
      sourceKind: input.sourceKind,
      chain: input.chain,
      symbol,
      quote,
      reference: references.get(rule.referenceCoinGeckoId) ?? null,
      previous: previousReferencePrice(input.previousSnapshot, sourceAsset),
    });
    if (!result) continue;
    if (result.warning) console.warn(result.warning);
    input.prices.set(sourceAsset, result.quote);
  }
}
