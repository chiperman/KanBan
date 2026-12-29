import assert from "node:assert/strict";
import test from "node:test";

import { ProductionBitgetReadOnly } from "@/server/asset-sources/bitget";
import type { Prices } from "@/server/ports";

const OBSERVED_AT = "2026-12-29T10:00:00.000Z";
const NOW = Date.parse(OBSERVED_AT);
const REGISTERED_AT = String(NOW - 7 * 24 * 60 * 60_000);
const NO_PRICES: Prices = {
  async quote() {
    return null;
  },
};
const RUNTIME = {
  now: () => NOW,
  sleep: async () => undefined,
  earnRequestIntervalMs: 0,
  retryDelaysMs: [] as readonly number[],
};

function response(data: unknown): Response {
  return new Response(
    JSON.stringify({ code: "00000", data, msg: "success", requestTime: NOW }),
    { headers: { "content-type": "application/json" } },
  );
}

function allAccountBalance(input: { earn?: string; spot?: string } = {}): unknown[] {
  return ["spot", "funding", "earn", "bots", "futures"].map((accountType) => ({
    accountType,
    usdtBalance: accountType === "earn"
      ? input.earn ?? "0"
      : accountType === "spot"
        ? input.spot ?? "0"
        : "0",
  }));
}

function classicFetch(fixture: {
  allAccountBalance?: unknown[];
  earnOverview?: unknown[];
  flexible?: unknown[];
  fixed?: unknown[];
  bills?: unknown[];
  spotAssets?: unknown[];
  cashPlusAsset?: unknown[];
} = {}) {
  return async (input: string | URL | Request): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    if (url.pathname === "/api/v2/spot/account/assets" && url.searchParams.has("coin")) {
      assert.equal(url.searchParams.get("coin"), "Cash%2B");
      return response(fixture.cashPlusAsset ?? []);
    }
    switch (url.pathname) {
      case "/api/v2/public/time":
        return response({ serverTime: String(NOW) });
      case "/api/v2/spot/account/info":
        return response({
          userId: "10001",
          parentId: "",
          authorities: ["coor"],
          regisTime: REGISTERED_AT,
        });
      case "/api/v2/spot/account/assets":
        return response(fixture.spotAssets ?? []);
      case "/api/v2/account/funding-assets":
        return response([]);
      case "/api/v2/account/bot-assets":
        return response([]);
      case "/api/v2/account/all-account-balance":
        return response(fixture.allAccountBalance ?? allAccountBalance());
      case "/api/v2/earn/account/assets":
        return response(fixture.earnOverview ?? []);
      case "/api/v2/earn/savings/assets":
        return response({
          resultList: url.searchParams.get("periodType") === "fixed"
            ? fixture.fixed ?? []
            : fixture.flexible ?? [],
          endId: "",
        });
      case "/api/v2/earn/sharkfin/account":
        return response({ usdtSubscribeAmount: "0" });
      case "/api/v2/earn/elite/assets":
        return response({ resultList: [] });
      case "/api/v2/spot/account/bills":
        return response(fixture.bills ?? []);
      case "/api/v2/spot/public/symbols":
        return response([]);
      case "/api/v2/spot/market/tickers":
        return response([]);
      default:
        throw new Error(`意外 Bitget 请求：${url.pathname}`);
    }
  };
}

async function readClassic(fixture: Parameters<typeof classicFetch>[0]) {
  const readOnly = new ProductionBitgetReadOnly(
    NO_PRICES,
    classicFetch(fixture),
    RUNTIME,
  );
  return readOnly.preview({
    apiKey: "bitget-test-key",
    apiSecret: "bitget-test-secret",
    passphrase: "bitget-test-passphrase",
    accountMode: "classic",
    observedAt: OBSERVED_AT,
  });
}

function utaFetch(fixture: {
  earnOverview?: unknown[];
  cashPlusBalance?: string;
} = {}) {
  return async (input: string | URL | Request): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : input.toString());
    switch (url.pathname) {
      case "/api/v2/public/time":
        return response({ serverTime: String(NOW) });
      case "/api/v3/account/info":
        return response({
          userId: "10001",
          parentId: "",
          permType: "read-only",
          permissions: ["uta_mgt", "uta_trade"],
          regisTime: REGISTERED_AT,
        });
      case "/api/v3/account/assets":
        return response({
          unrealisedPnl: "0",
          positionValue: "0",
          mmr: "0",
          imr: "0",
          assets: [],
        });
      case "/api/v3/account/funding-assets":
        return response([]);
      case "/api/v3/position/current-position":
        return response({ list: [] });
      case "/api/v3/trade/unfilled-orders":
        return response({ list: [], cursor: "" });
      case "/api/v2/earn/account/assets":
        return response(fixture.earnOverview ?? []);
      case "/api/v2/earn/savings/assets":
        return response({ resultList: [], endId: "" });
      case "/api/v2/earn/sharkfin/account":
        return response({ usdtSubscribeAmount: "0" });
      case "/api/v2/earn/elite/assets":
        return response({ resultList: [] });
      case "/api/v3/earn/cashplus/positions":
        return response({ balance: fixture.cashPlusBalance ?? "0" });
      case "/api/v2/spot/public/symbols":
        return response([]);
      case "/api/v2/spot/market/tickers":
        return response([]);
      default:
        throw new Error(`意外 Bitget 请求：${url.pathname}`);
    }
  };
}

test("Bitget Classic 总览含现金宝且 Cash+ 同额时只保留一份持仓", async () => {
  const result = await readClassic({
    allAccountBalance: allAccountBalance({ spot: "718.176" }),
    earnOverview: [{ coin: "USDT", amount: "718.176" }],
    spotAssets: [{
      coin: "Cash+",
      available: "718.176",
      frozen: "0",
      locked: "0",
      limitAvailable: null,
    }],
  });

  assert.deepEqual(result.snapshot.total, { amount: "718.176", currency: "USDT" });
  assert.equal(result.snapshot.coverage?.status, "complete");
  assert.equal(result.snapshot.coverage?.totalIsAuthoritative, true);
  assert.deepEqual(
    result.snapshot.holdings.map((holding) => ({
      name: holding.name,
      sourceAsset: holding.sourceAsset,
      sourceAccount: holding.sourceAccount,
      sourceProduct: holding.sourceProduct,
      quantity: holding.quantity,
      marketValue: holding.marketValue,
    })),
    [{
      name: "Cash+ · Cash+（现金宝）",
      sourceAsset: "Cash+",
      sourceAccount: "earn",
      sourceProduct: "cash-plus",
      quantity: "718.176",
      marketValue: "718.176",
    }],
  );
});

test("Bitget Classic 账户未列 Cash+ 时用凭证余额核对同一笔总览", async () => {
  const result = await readClassic({
    allAccountBalance: allAccountBalance({ earn: "718.176" }),
    earnOverview: [{ coin: "USDT", amount: "718.176" }],
    bills: [{ coin: "Cash+", balance: "718.176" }],
  });

  assert.deepEqual(result.snapshot.total, { amount: "718.176", currency: "USDT" });
  assert.equal(result.snapshot.coverage?.status, "complete");
  assert.deepEqual(
    result.snapshot.holdings.map((holding) => [holding.name, holding.quantity]),
    [["Cash+ · Cash+（现金宝）", "718.176"]],
  );
});

test("Bitget Classic 凭证流为空时按单币余额读取 Cash+", async () => {
  const result = await readClassic({
    allAccountBalance: allAccountBalance({ earn: "718.176" }),
    earnOverview: [{ coin: "USDT", amount: "718.176" }],
    cashPlusAsset: [{
      coin: "Cash+",
      available: "700",
      frozen: "0",
      locked: "18.176",
      limitAvailable: null,
    }],
  });

  assert.deepEqual(result.snapshot.total, { amount: "718.176", currency: "USDT" });
  assert.equal(result.snapshot.coverage?.status, "complete");
  assert.deepEqual(
    result.snapshot.holdings.map((holding) => [holding.name, holding.quantity]),
    [["Cash+ · Cash+（现金宝）", "718.176"]],
  );
});

test("Bitget Classic 分别保留活期、定期与 Cash+ 且不重复计入总览", async () => {
  const result = await readClassic({
    allAccountBalance: allAccountBalance({ earn: "868.176" }),
    earnOverview: [{ coin: "USDT", amount: "868.176" }],
    flexible: [{
      orderId: "flex-1",
      productId: "flexible-product",
      productCoin: "USDT",
      periodType: "flexible",
      holdAmount: "100",
    }],
    fixed: [{
      orderId: "fixed-1",
      productId: "fixed-product",
      productCoin: "USDT",
      periodType: "fixed",
      holdAmount: "50",
    }],
    bills: [{ coin: "Cash+", balance: "718.176" }],
  });

  assert.deepEqual(result.snapshot.total, { amount: "868.176", currency: "USDT" });
  assert.equal(result.snapshot.coverage?.status, "complete");
  assert.deepEqual(
    result.snapshot.holdings.map((holding) => [holding.name, holding.quantity]),
    [
      ["Cash+ · Cash+（现金宝）", "718.176"],
      ["USDT · 活期 Earn", "100"],
      ["USDT · 定期 Earn", "50"],
    ],
  );
  assert.ok(
    result.snapshot.holdings.every((holding) =>
      holding.sourceAccount === "earn-flexible" ||
      holding.sourceAccount === "earn-locked" ||
      holding.sourceProduct === "cash-plus"
    ),
  );
});

test("Bitget Classic 总览与 Cash+ 凭证不一致时标记部分覆盖", async () => {
  const result = await readClassic({
    allAccountBalance: allAccountBalance({ earn: "718.176" }),
    earnOverview: [{ coin: "USDT", amount: "718.176" }],
    bills: [{ coin: "Cash+", balance: "700" }],
  });

  assert.deepEqual(result.snapshot.total, { amount: "718.176", currency: "USDT" });
  assert.equal(result.snapshot.coverage?.status, "partial");
  assert.equal(result.snapshot.coverage?.totalIsAuthoritative, true);
  assert.equal(
    result.snapshot.coverage?.products.find(({ product }) =>
      product === "savings-flexible"
    )?.capability,
    "unknown",
  );
  assert.deepEqual(
    result.snapshot.holdings.map((holding) => [holding.name, holding.quantity]),
    [["Cash+ · Cash+（现金宝）", "700"]],
  );
});

test("Bitget Classic 全账户总览漏记已确认现金宝时拒绝快照", async () => {
  await assert.rejects(
    readClassic({
      allAccountBalance: allAccountBalance(),
      earnOverview: [{ coin: "USDT", amount: "718.176" }],
      bills: [{ coin: "Cash+", balance: "718.176" }],
    }),
    /Bitget 全账户总览未覆盖已确认的理财持仓/,
  );
});

test("Bitget UTA 无法核对理财汇总与美元现金宝估值时拒绝快照", async () => {
  const readOnly = new ProductionBitgetReadOnly(
    NO_PRICES,
    utaFetch({
      earnOverview: [{ coin: "USDT", amount: "718.176" }],
      cashPlusBalance: "718.176",
    }),
    RUNTIME,
  );

  await assert.rejects(
    readOnly.preview({
      apiKey: "bitget-test-key",
      apiSecret: "bitget-test-secret",
      passphrase: "bitget-test-passphrase",
      accountMode: "uta",
      observedAt: OBSERVED_AT,
    }),
    /Bitget 统一账户理财汇总与产品明细无法核对/,
  );
});
