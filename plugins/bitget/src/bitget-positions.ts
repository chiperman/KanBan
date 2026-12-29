import {
  decimalAdd,
  decimalCompare,
  decimalSubtract,
} from "@/domain/decimal";
import { createJsonDecoder, type JsonRecord } from "../../sdk/json";
import type { AssetHolding } from "@/server/ports";
import { positiveDecimal } from "../../sdk/value-guards";
import { CASH_PLUS_COIN } from "./bitget-client";

const { record, list, text, nonNegativeDecimal: decimal } = createJsonDecoder("Bitget");
const positive = positiveDecimal;

export function isCashPlus(asset: string): boolean {
  return asset.toUpperCase() === CASH_PLUS_COIN.toUpperCase();
}

export function classicSpotQuantity(item: JsonRecord): string {
  // Cash+ 的单币查询和现货列表都可能返回 null。
  const limit = item.limitAvailable == null && isCashPlus(text(item.coin, "coin"))
    ? "0"
    : item.limitAvailable;
  return decimalAdd(
    decimal(item.available, "available"),
    decimal(item.frozen, "frozen"),
    decimal(item.locked, "locked"),
    decimal(limit, "limitAvailable"),
  );
}

export interface BitgetPosition {
  asset: string;
  quantity: string;
  account: NonNullable<AssetHolding["sourceAccount"]>;
  sourceProduct: string;
  providerPositionId?: string;
  nativeValue?: {
    amount: string;
    currency: "USDT" | "USD";
    pricedAt: string;
    source: string;
  };
}

export function earnBalances(raw: unknown): Map<string, string> {
  const balances = new Map<string, string>();
  for (const item of list(raw, "Bitget earn/account/assets data")) {
    const coin = text(item.coin, "coin");
    const key = isCashPlus(coin) ? CASH_PLUS_COIN : coin;
    if (balances.has(key)) throw new Error("Bitget Earn 总览出现重复币种");
    balances.set(key, decimal(item.amount, "amount"));
  }
  return balances;
}

function isSavings(position: BitgetPosition): boolean {
  return position.account === "earn-flexible" || position.account === "earn-locked";
}

/**
 * Earn 按申购币种汇总，Cash+ 只有一份凭证，可能同时覆盖 USDT 和 USDC。
 * 先核对所有产品，再决定能否用总览替代普通理财。不能把总览与它的分项并列。
 */
export function reconcileEarn(
  positions: readonly BitgetPosition[],
  overview: ReadonlyMap<string, string>,
) {
  const cash = positions.find(row => row.sourceProduct === "cash-plus");
  const savings = new Map<string, string>();
  const otherProducts = new Map<string, string>();
  for (const row of positions) {
    if (isSavings(row)) {
      savings.set(row.asset, decimalAdd(savings.get(row.asset) ?? "0", row.quantity));
    } else if (row.sourceProduct === "sharkfin" || row.sourceProduct === "onchain-elite") {
      otherProducts.set(row.asset, decimalAdd(otherProducts.get(row.asset) ?? "0", row.quantity));
    }
  }

  const aggregates = new Map<string, string>();
  let cashUnits = "0";
  let mismatch = false;
  for (const [coin, amount] of overview) {
    if (isCashPlus(coin)) continue;
    const ordinary = savings.get(coin) ?? "0";
    const separate = otherProducts.get(coin) ?? "0";
    const remainder = decimalSubtract(amount, decimalAdd(ordinary, separate));
    if (decimalCompare(amount, ordinary) === 0 || decimalCompare(remainder, "0") === 0) {
      continue;
    }
    if (!positive(remainder)) {
      // 接口跨过申赎时点时，较小的总览不能抹掉仍有凭据的仓位。
      mismatch = true;
    } else if (cash && (coin === "USDT" || coin === "USDC")) {
      cashUnits = decimalAdd(cashUnits, remainder);
    } else if (positive(separate)) {
      mismatch = true;
    } else {
      aggregates.set(coin, amount);
    }
  }
  // UTA 的独立持仓接口只返回美元，不能当作凭证数量参与比较。
  if (
    cash && positive(cashUnits) &&
    (cash.asset === "USD" || decimalCompare(cashUnits, cash.quantity) !== 0)
  ) {
    mismatch = true;
  }
  const reconciled = positions.filter(row => !isSavings(row) || !aggregates.has(row.asset));
  for (const [asset, quantity] of aggregates) {
    reconciled.push({ asset, quantity, account: "earn", sourceProduct: "savings" });
  }
  return { positions: reconciled, mismatch };
}

function addPosition(
  values: Map<string, BitgetPosition>,
  asset: string,
  quantity: string,
  account: BitgetPosition["account"],
  nativeValue?: BitgetPosition["nativeValue"],
  detail: {
    sourceProduct?: string;
    providerPositionId?: string;
  } = {},
): void {
  if (!positive(quantity)) return;
  const sourceProduct = detail.sourceProduct ?? (
    account === "spot"
      ? "spot"
      : account === "funding"
        ? "funding"
        : account === "trading-bot"
          ? "futures-bot"
          : account === "earn-flexible"
            ? "savings-flexible"
            : account === "earn-locked"
              ? "savings-fixed"
              : account === "staking"
                ? "onchain-elite"
                : "savings"
  );
  const key = [
    account,
    sourceProduct,
    detail.providerPositionId ?? "aggregate",
    asset,
  ].join(":");
  const previous = values.get(key);
  values.set(key, {
    asset,
    account,
    sourceProduct,
    ...(detail.providerPositionId
      ? { providerPositionId: detail.providerPositionId }
      : {}),
    quantity: previous ? decimalAdd(previous.quantity, quantity) : quantity,
    nativeValue: previous ? undefined : nativeValue,
  });
}

export function extractClassicPositions(input: {
  spot: unknown;
  funding: unknown;
  botFutures: unknown;
  flexiblePages: unknown[];
  fixedPages: unknown[];
  sharkfinAccount: unknown;
  eliteAssets: unknown;
  observedAt: string;
  fundingObservedAt?: string;
  botObservedAt?: string;
}): BitgetPosition[] {
  const positions = new Map<string, BitgetPosition>();
  for (const item of list(input.spot, "Bitget spot/account/assets data")) {
    addPosition(
      positions,
      text(item.coin, "coin"),
      classicSpotQuantity(item),
      "spot",
    );
  }
  for (const item of list(input.funding, "Bitget account/funding-assets data")) {
    addPosition(
      positions,
      text(item.coin, "coin"),
      decimalAdd(
        decimal(item.available, "available"),
        decimal(item.frozen, "frozen"),
      ),
      "funding",
      {
        amount: decimal(item.usdtValue, "usdtValue"),
        currency: "USDT",
        pricedAt: input.fundingObservedAt ?? input.observedAt,
        source: "Bitget Funding usdtValue",
      },
    );
  }
  for (const item of list(input.botFutures, "Bitget bot account data")) {
    addPosition(
      positions,
      text(item.coin, "coin"),
      decimal(item.equity, "equity"),
      "trading-bot",
      {
        amount: decimal(item.usdtValue, "usdtValue"),
        currency: "USDT",
        pricedAt: input.botObservedAt ?? input.observedAt,
        source: "Bitget 合约交易机器人 usdtValue",
      },
    );
  }
  for (const [pages, account] of [
    [input.flexiblePages, "earn-flexible"],
    [input.fixedPages, "earn-locked"],
  ] as const) {
    const seen = new Map<string, { coin: string; amount: string }>();
    for (const rawPage of pages) {
      const page = record(rawPage, "Bitget savings assets data");
      for (const item of list(page.resultList, "Bitget savings resultList")) {
        const periodType = account === "earn-flexible" ? "flexible" : "fixed";
        if (item.periodType !== periodType) {
          throw new Error(`Bitget Earn 返回错误 periodType：${String(item.periodType)}`);
        }
        const identity = typeof item.orderId === "string" && item.orderId
          ? item.orderId
          : `${text(item.productId, "productId")}:${periodType}`;
        const amount = decimal(item.holdAmount, "holdAmount");
        const coin = text(item.productCoin, "productCoin");
        const previous = seen.get(identity);
        if (previous) {
          if (previous.coin !== coin || decimalCompare(previous.amount, amount) !== 0) {
            throw new Error("Bitget Earn 重复仓位数量不一致");
          }
          continue;
        }
        seen.set(identity, { coin, amount });
        addPosition(positions, coin, amount, account);
      }
    }
  }
  const sharkfin = record(
    input.sharkfinAccount,
    "Bitget earn/sharkfin/account data",
  );
  const sharkfinAmount = decimal(
    sharkfin.usdtSubscribeAmount,
    "usdtSubscribeAmount",
  );
  addPosition(
    positions,
    "USDT",
    sharkfinAmount,
    "earn",
    {
      amount: sharkfinAmount,
      currency: "USDT",
      pricedAt: input.observedAt,
      source: "Bitget SharkFin usdtSubscribeAmount",
    },
    {
      sourceProduct: "sharkfin",
      providerPositionId: "aggregate",
    },
  );
  const elite = record(input.eliteAssets, "Bitget earn/elite/assets data");
  const eliteIds = new Set<string>();
  for (
    const item of list(
      elite.resultList,
      "Bitget earn/elite/assets resultList",
    )
  ) {
    const productId = text(item.productId, "productId");
    if (eliteIds.has(productId)) {
      throw new Error("Bitget On-chain Elite 出现重复 productId");
    }
    eliteIds.add(productId);
    addPosition(
      positions,
      text(item.productCoin, "productCoin"),
      decimal(item.holdingAmount, "holdingAmount"),
      "staking",
      {
        amount: decimal(item.usdtHoldingAmount, "usdtHoldingAmount"),
        currency: "USDT",
        pricedAt: input.observedAt,
        source: "Bitget On-chain Elite usdtHoldingAmount",
      },
      {
        sourceProduct: "onchain-elite",
        providerPositionId: productId,
      },
    );
  }
  return [...positions.values()];
}

export function extractUtaPositions(input: {
  assets: unknown;
  funding: unknown;
  flexiblePages: unknown[];
  fixedPages: unknown[];
  sharkfinAccount: unknown;
  eliteAssets: unknown;
  observedAt: string;
  assetsObservedAt: string;
}): BitgetPosition[] {
  const root = record(input.assets, "Bitget UTA account/assets data");
  for (const field of ["unrealisedPnl", "positionValue", "mmr", "imr"] as const) {
    if (decimalCompare(decimal(root[field], field), "0") !== 0) {
      throw new Error(`Bitget UTA ${field} 非零，无法证明纯现金范围`);
    }
  }
  const spot = list(root.assets, "Bitget UTA assets").map((item) => {
    if (decimalCompare(decimal(item.debt, "debt"), "0") !== 0) {
      throw new Error("Bitget UTA debt 非零，无法证明纯现金范围");
    }
    return item;
  });
  const funding = list(input.funding, "Bitget UTA funding assets").map((item) => {
    const balance = decimal(item.balance, "balance");
    const components = decimalAdd(
      decimal(item.available, "available"),
      decimal(item.frozen, "frozen"),
    );
    if (decimalCompare(balance, components) !== 0) {
      throw new Error("Bitget UTA Funding balance 与 available/frozen 不一致");
    }
    return item;
  });
  const classicShape = extractClassicPositions({
    spot: spot.map((item) => ({
      coin: item.coin,
      available: item.balance,
      frozen: "0",
      locked: "0",
      limitAvailable: "0",
    })),
    funding: funding.map((item) => ({
      coin: item.coin,
      available: item.balance,
      frozen: "0",
      usdtValue: "0",
    })),
    botFutures: [],
    flexiblePages: input.flexiblePages,
    fixedPages: input.fixedPages,
    sharkfinAccount: input.sharkfinAccount,
    eliteAssets: input.eliteAssets,
    observedAt: input.observedAt,
  });
  const nativeByCoin = new Map(
    spot.map((item) => [text(item.coin, "coin"), decimal(item.usdValue, "usdValue")]),
  );
  return classicShape.map((position) =>
    position.account === "spot"
      ? {
          ...position,
          nativeValue: {
            amount: nativeByCoin.get(position.asset) ?? "0",
            currency: "USD" as const,
            pricedAt: input.assetsObservedAt,
            source: "Bitget UTA usdValue",
          },
        }
      : position.account === "funding"
        ? { ...position, nativeValue: undefined }
        : position,
  );
}
