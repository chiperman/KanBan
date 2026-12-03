import { createHash } from "node:crypto";

import { decimalAdd, decimalCompare, decimalMultiply } from "@/domain/decimal";
import type { AssetHolding, AssetSnapshot } from "@/domain/assets";
import type { AssetSourcePluginAuthorization } from "../../sdk/protocol";

/** 只声明本插件用到的两个只读 /info 查询；测试可以直接替换为本地实现。 */
export interface HyperliquidInfoClient {
  getSpotBalances(params: { user: string }): Promise<{
    balances: Array<{ coin: string; token: number; total: string }>;
  }>;
  getSpotAssetContexts(): Promise<[
    { tokens: Array<{ index: number; name: string; fullName: string | null }>;
      universe: Array<{ name: string; isCanonical: boolean; tokens: [number, number] }> },
    Array<{ coin: string; midPx: string | null }>,
  ]>;
}

const ADDRESS_PATTERN = /^0x[0-9a-fA-F]{40}$/;
const USDC_TOKEN_INDEX = 0;
const PRICE_SOURCE = "Hyperliquid 现货 /info";

export function normalizeAddress(value: unknown): string {
  const address = typeof value === "string" ? value.trim() : "";
  if (!ADDRESS_PATTERN.test(address)) throw new Error("请输入 0x 开头的 42 位 Hyperliquid 公开地址");
  return address.toLowerCase();
}

function parseCredentials(credentials: string): string {
  try {
    return normalizeAddress((JSON.parse(credentials) as { address?: unknown }).address);
  } catch {
    throw new Error("Hyperliquid 来源配置格式无效");
  }
}

/** 每个基础代币选一个以 USDC 计价且有中间价的交易对；优先官方（canonical）交易对。 */
function usdcPrices(
  meta: Awaited<ReturnType<HyperliquidInfoClient["getSpotAssetContexts"]>>[0],
  contexts: Awaited<ReturnType<HyperliquidInfoClient["getSpotAssetContexts"]>>[1],
): Map<number, string> {
  // 行情数组与 universe 的下标不一致，必须按交易对名称（coin）配对。
  const midByPair = new Map(contexts.map(({ coin, midPx }) => [coin, midPx]));
  const prices = new Map<number, { price: string; canonical: boolean }>();
  for (const pair of meta.universe) {
    const [base, quote] = pair.tokens;
    const price = midByPair.get(pair.name);
    if (quote !== USDC_TOKEN_INDEX || !price || decimalCompare(price, "0") <= 0) continue;
    const current = prices.get(base);
    if (!current || (pair.isCanonical && !current.canonical)) prices.set(base, { price, canonical: pair.isCanonical });
  }
  return new Map([...prices].map(([token, { price }]) => [token, price]));
}

export class HyperliquidSpotReader {
  constructor(private readonly client: HyperliquidInfoClient) {}

  async authorize(address: unknown, observedAt: string, signal?: AbortSignal): Promise<AssetSourcePluginAuthorization> {
    const user = normalizeAddress(address);
    return {
      credentials: JSON.stringify({ address: user }),
      account: {
        id: `hyperliquid:${createHash("sha256").update(user).digest("hex").slice(0, 12)}`,
        label: `Hyperliquid 观察账户 · ${user.slice(0, 6)}…${user.slice(-4)}`,
      },
      permissions: ["public-address", "market-data"],
      snapshot: await this.snapshot(user, observedAt, signal),
      investmentBookId: "crypto",
    };
  }

  revalidate(credentials: string, observedAt: string, signal?: AbortSignal): Promise<AssetSourcePluginAuthorization> {
    return this.authorize(parseCredentials(credentials), observedAt, signal);
  }

  async read(credentials: string, observedAt: string, signal?: AbortSignal): Promise<AssetSnapshot> {
    return this.snapshot(parseCredentials(credentials), observedAt, signal);
  }

  private async snapshot(user: string, observedAt: string, signal?: AbortSignal): Promise<AssetSnapshot> {
    const { balances } = await this.client.getSpotBalances({ user });
    signal?.throwIfAborted();
    // 缺少行情时保留余额并标为未估值，不让行情故障掩盖账户数据。
    let metadata: Awaited<ReturnType<HyperliquidInfoClient["getSpotAssetContexts"]>>[0] | null = null;
    let prices = new Map<number, string>();
    try {
      const [meta, contexts] = await this.client.getSpotAssetContexts();
      metadata = meta;
      prices = usdcPrices(meta, contexts);
    } catch {
      signal?.throwIfAborted();
    }
    signal?.throwIfAborted();
    const holdings = balances.filter(({ total }) => decimalCompare(total, "0") > 0).map((balance): AssetHolding => {
      const token = metadata?.tokens.find(({ index }) => index === balance.token);
      const price = balance.token === USDC_TOKEN_INDEX ? "1" : prices.get(balance.token) ?? null;
      const marketValue = price ? decimalMultiply(balance.total, price) : null;
      return {
        symbol: balance.coin,
        name: token?.fullName ?? token?.name ?? balance.coin,
        sourceAsset: `hyperliquid:spot:${balance.token}`,
        sourceAccount: "spot",
        sourceProduct: "spot",
        quantity: balance.total,
        currency: "USD",
        assetClass: "crypto",
        currentPrice: price ? { amount: price, currency: "USD" } : null,
        marketValue,
        sourceMarketValue: marketValue ? { amount: marketValue, currency: "USD" } : null,
        valuation: price
          ? { status: "valued", priceSource: PRICE_SOURCE, pricedAt: observedAt }
          : { status: "unvalued", reason: metadata ? "没有以 USDC 计价且有中间价的现货交易对" : "Hyperliquid 现货行情暂不可用" },
        costPrice: null,
        platformProfit: null,
        changePercent: null,
      };
    }).sort((left, right) => {
      if (left.marketValue === null) return right.marketValue === null ? 0 : 1;
      if (right.marketValue === null) return -1;
      return decimalCompare(right.marketValue, left.marketValue);
    });
    return {
      total: {
        amount: holdings.reduce((sum, { marketValue }) => marketValue ? decimalAdd(sum, marketValue) : sum, "0"),
        currency: "USD",
      },
      holdings,
      exchangeRates: [],
      syncedAt: observedAt,
      coverage: {
        status: "partial",
        totalIsAuthoritative: false,
        products: [
          { product: "hyperliquid-spot", capability: "detailed", freshness: "current", message: null },
          { product: "hyperliquid-perpetuals", capability: "unsupported", freshness: "current", message: "首版暂不读取永续合约持仓" },
        ],
        unexplainedValue: null,
        excludedPositiveAccounts: [],
      },
    };
  }
}
