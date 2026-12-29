import { decimalCompare } from "@/domain/decimal";
import { createJsonDecoder } from "../../sdk/json";
import type { AssetSnapshot, BitgetAccountMode } from "@/server/ports";
import type { Prices } from "../../sdk/host-capabilities";
import { usdtUsdValuation } from "../../sdk/valuation-policy";
import { BitgetClient, CASH_PLUS_COIN } from "./bitget-client";
import {
  validateClassicAccountInfo,
  validateUtaAccountInfo,
  type BitgetIdentity,
} from "./bitget-identity";
import {
  classicSpotQuantity,
  earnBalances,
  extractClassicPositions,
  extractUtaPositions,
  isCashPlus,
  reconcileEarn,
  type BitgetPosition,
} from "./bitget-positions";
import {
  bitgetCoverage,
  classicAccountCoverage,
  nativeUsdtUsdQuote,
  valuePositions,
} from "./bitget-valuation";

const { record, list, text, nonNegativeDecimal: decimal } = createJsonDecoder("Bitget");

async function classicCashPlusBalance(client: BitgetClient): Promise<string> {
  // Classic 的 hold_only 可能不列出现金宝。凭证流水的 balance 已含复利和赎回。
  const bills = list(await client.classicCashPlusBills(), "Bitget Cash+ bills");
  if (bills.length) {
    if (bills.length !== 1 || !isCashPlus(text(bills[0].coin, "coin"))) {
      throw new Error("Bitget Cash+ 最新流水不匹配");
    }
    return decimal(bills[0].balance, "Cash+ balance");
  }
  // 流水有查询期限，空列表不能证明余额为零。
  const assets = list(await client.classicCashPlusAsset(), "Bitget Cash+ assets");
  if (assets.length !== 1 || !isCashPlus(text(assets[0].coin, "coin"))) {
    throw new Error("Bitget 无法确认现金宝余额");
  }
  return classicSpotQuantity(assets[0]);
}

async function includeCashPlus(
  client: BitgetClient,
  mode: BitgetAccountMode,
  accounts: BitgetPosition[],
  earnReceipt: string | undefined,
  observedAt: string,
): Promise<BitgetPosition[]> {
  const receipts = accounts.filter(position => isCashPlus(position.asset));
  const quantity = earnReceipt && decimalCompare(earnReceipt, "0") > 0
    ? earnReceipt
    : receipts[0]?.quantity;
  if (quantity !== undefined && receipts.some(row => decimalCompare(row.quantity, quantity) !== 0)) {
    throw new Error("Bitget 多处现金宝凭证余额不一致");
  }
  const classic = mode === "classic";
  const currency = classic ? "USDT" : "USD";
  const native = receipts.find(row => row.nativeValue?.currency === currency)?.nativeValue;
  // 账户明细中已有凭证时只重分类，保留可用的平台估值。UTA 独立持仓金额也是 USD。
  let value: NonNullable<BitgetPosition["nativeValue"]>;
  if (native?.currency === currency && decimalCompare(native.amount, "0") > 0) {
    value = native;
  } else if (classic) {
    const amount = quantity ?? await classicCashPlusBalance(client);
    value = { amount, currency, pricedAt: observedAt, source: "Bitget Cash+ 凭证按 1:1 USDT 估算" };
  } else {
    const cash = record(await client.utaCashPlusPositions(), "Bitget Cash+ positions");
    const amount = decimal(cash.balance, "Cash+ balance");
    value = { amount, currency, pricedAt: observedAt, source: "Bitget Cash+ 美元估值" };
  }
  if (decimalCompare(value.amount, "0") === 0) {
    if (quantity !== undefined) {
      throw new Error("Bitget 现金宝有持仓但平台估值为零");
    }
    return accounts;
  }
  const positions = accounts.filter(position => !isCashPlus(position.asset));
  positions.push({
    asset: classic || quantity !== undefined ? CASH_PLUS_COIN : "USD",
    quantity: quantity ?? value.amount,
    account: "earn",
    sourceProduct: "cash-plus",
    providerPositionId: "aggregate",
    nativeValue: value,
  });
  return positions;
}

async function collectSavingsPages(
  client: BitgetClient,
  periodType: "flexible" | "fixed",
  registeredAt: string,
  observedAt: string,
): Promise<unknown[]> {
  const pages: unknown[] = [];
  const earliest = Number(registeredAt);
  const latest = Date.parse(observedAt);
  if (!Number.isSafeInteger(earliest) || earliest > latest) {
    throw new Error("Bitget Earn 注册时间范围无效");
  }
  const windowMs = 90 * 24 * 60 * 60_000;
  let windowEnd = latest;
  let requestCount = 0;
  while (windowEnd >= earliest) {
    const windowStart = Math.max(earliest, windowEnd - windowMs + 1);
    const cursors = new Set<string>();
    let cursor: string | undefined;
    for (;;) {
      requestCount += 1;
      if (requestCount > 1000) {
        throw new Error(`Bitget ${periodType} Earn 分页超过安全上限`);
      }
      const raw = await client.savings(
        periodType,
        String(windowStart),
        String(windowEnd),
        cursor,
      );
      const data = record(raw, `Bitget ${periodType} Earn data`);
      const rows = list(data.resultList, `Bitget ${periodType} Earn resultList`);
      pages.push(data);
      if (typeof data.endId !== "string") {
        throw new Error(`Bitget ${periodType} Earn 响应缺少 endId`);
      }
      const endId = data.endId;
      if (rows.length === 0 || endId === "") break;
      if (cursors.has(endId)) {
        throw new Error(`Bitget ${periodType} Earn 分页游标重复`);
      }
      cursors.add(endId);
      cursor = endId;
    }
    windowEnd = windowStart - 1;
  }
  return pages;
}

async function validateUtaCashOnly(client: BitgetClient): Promise<void> {
  for (const category of ["USDT-FUTURES", "USDC-FUTURES", "COIN-FUTURES"]) {
    const data = record(
      await client.utaPositions(category),
      `Bitget UTA ${category} positions`,
    );
    for (const position of list(data.list, `Bitget UTA ${category} position list`)) {
      if (decimalCompare(decimal(position.total, "total"), "0") !== 0) {
        throw new Error(`Bitget UTA ${category} 存在合约持仓`);
      }
    }
  }
  for (const category of [
    "MARGIN",
    "USDT-FUTURES",
    "USDC-FUTURES",
    "COIN-FUTURES",
  ]) {
    const cursors = new Set<string>();
    let cursor: string | undefined;
    for (let page = 0; page < 100; page += 1) {
      const data = record(
        await client.utaOrders(category, cursor),
        `Bitget UTA ${category} open orders`,
      );
      if (list(data.list, `Bitget UTA ${category} order list`).length > 0) {
        throw new Error(`Bitget UTA ${category} 存在未成交挂单`);
      }
      if (typeof data.cursor !== "string") {
        throw new Error("Bitget UTA 挂单响应缺少 cursor");
      }
      const next = data.cursor;
      if (next === "") break;
      if (cursors.has(next)) throw new Error("Bitget UTA 挂单分页游标重复");
      cursors.add(next);
      cursor = next;
      if (page === 99) throw new Error("Bitget UTA 挂单分页超过安全上限");
    }
  }
}

export async function readFullSnapshot(input: {
  client: BitgetClient;
  prices: Prices;
  observedAt: string;
  accountMode: BitgetAccountMode;
}): Promise<{
  identity: BitgetIdentity;
  snapshot: AssetSnapshot;
}> {
  await input.client.syncTime();
  const accountInfo = await input.client.accountInfo(input.accountMode);
  const identity = input.accountMode === "classic"
    ? validateClassicAccountInfo(accountInfo)
    : validateUtaAccountInfo(accountInfo);
  if (input.accountMode === "uta") await validateUtaCashOnly(input.client);
  const accountAssetsObservation = await input.client.accountAssets(input.accountMode);
  const fundingObservation = await input.client.funding(input.accountMode);
  const botObservation = input.accountMode === "classic"
    ? await input.client.botAssets()
    : null;
  const allAccountBalance = input.accountMode === "classic"
    ? await input.client.allAccountBalance()
    : null;
  const accountAssets = accountAssetsObservation.data;
  const funding = fundingObservation.data;
  const overview = earnBalances(await input.client.earnOverview());
  const flexiblePages = await collectSavingsPages(
    input.client,
    "flexible",
    identity.registeredAt,
    input.observedAt,
  );
  const fixedPages = await collectSavingsPages(
    input.client,
    "fixed",
    identity.registeredAt,
    input.observedAt,
  );
  const sharkfinAccount = await input.client.sharkfinAccount();
  const eliteAssets = await input.client.eliteAssets();
  const [instruments, tickers] = await Promise.all([
    input.client.instruments(),
    input.client.tickers(),
  ]);
  const usdtUsd = await usdtUsdValuation({
    native: nativeUsdtUsdQuote(instruments, tickers, input.observedAt),
    nativeSource: "Bitget 现货 USDTUSD",
    observedAt: input.observedAt,
    prices: input.prices,
  });
  const accounts = input.accountMode === "classic"
    ? extractClassicPositions({
        spot: accountAssets,
        funding,
        botFutures: botObservation?.data ?? [],
        flexiblePages,
        fixedPages,
        sharkfinAccount,
        eliteAssets,
        observedAt: input.observedAt,
        fundingObservedAt: fundingObservation.requestTime,
        botObservedAt: botObservation?.requestTime,
      })
    : extractUtaPositions({
        assets: accountAssets,
        funding,
        flexiblePages,
        fixedPages,
        sharkfinAccount,
        eliteAssets,
        observedAt: input.observedAt,
        assetsObservedAt: accountAssetsObservation.requestTime,
      });
  const withCash = await includeCashPlus(
    input.client, input.accountMode, accounts, overview.get(CASH_PLUS_COIN), input.observedAt,
  );
  const { positions, mismatch } = reconcileEarn(withCash, overview);
  if (mismatch && input.accountMode === "uta") {
    throw new Error("Bitget 统一账户理财汇总与产品明细无法核对，请稍后重新同步");
  }
  const classic = input.accountMode === "classic"
    ? classicAccountCoverage({
        overview: allAccountBalance,
        positions,
        earnMismatch: mismatch,
        earnUsdt: overview.get("USDT") ?? "0",
        receiptAccounts: accounts.filter(row => isCashPlus(row.asset)).map(row => row.account),
      })
    : null;
  const snapshot = valuePositions({
    positions,
    instruments,
    tickers,
    observedAt: input.observedAt,
    usdtUsdQuote: usdtUsd.quote,
    usdtUsdSource: usdtUsd.source,
    targetCurrency: classic ? "USDT" : "USD",
    authoritativeTotal: classic?.total,
    coverage: classic?.coverage ?? bitgetCoverage("uta", positions, {
      status: "complete",
      unexplainedValue: null,
      excludedPositiveAccounts: [],
    }),
  });
  return { identity, snapshot };
}
