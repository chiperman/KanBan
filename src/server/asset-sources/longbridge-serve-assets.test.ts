import assert from "node:assert/strict";
import test from "node:test";
import { ServeLongbridgeSourceRefresher } from "@/server/asset-sources/longbridge-serve-assets";
import type { AssetSourceRefresher, AssetSourceSummary } from "@/server/ports";
import { connectionReference } from "./longbridge-connection";

const identity = { memberId: "123", accountChannel: "channel" };
const reference = connectionReference({ version: 1, mode: "cli", accountId: "client-fingerprint", account: identity });
const at = "2026-09-26T13:00:00.000Z";
const source: AssetSourceSummary = {
  id: "longbridge-test", kind: "longbridge", label: "长桥", accountId: "client-fingerprint",
  permissions: ["account", "positions", "market-data"], credentialReference: reference, lifecycle: "connected",
  snapshot: { total: { amount: "100", currency: "USD" }, holdings: [], exchangeRates: [], syncedAt: at },
  sync: { status: "current", lastSuccessfulAt: at, lastAttemptAt: at, error: null },
};
const input: Parameters<AssetSourceRefresher["refresh"]>[0] = {
  source, credentials: reference, mode: "all", attemptedAt: at,
  signal: new AbortController().signal, persistCredentials: async () => { throw new Error("禁止写凭证"); },
};
function fixture(options: { fail?: string; malformed?: string; mismatch?: boolean; switchAccount?: boolean; regular?: boolean; abort?: AbortController } = {}) {
  const calls: string[] = [];
  let closes = 0;
  let identities = 0;
  const data: Record<string, unknown> = {
    "trade.account_balance": [{ currency: "USD", net_assets: "5000", total_cash: "4000", cash_infos: [] }],
    "trade.stock_positions": { list: [{ account_channel: "channel", stock_info: [{ symbol: "700.HK", symbol_name: "腾讯", quantity: "2", currency: "HKD", cost_price: "100" }] }] },
    "trade.fund_positions": { list: [] },
    "api.get": { exchanges: [{ base_currency: "USD", other_currency: "HKD", average_rate: 0.128 }] },
    "quote.quote": [{ symbol: "700.HK", last_done: "500", prev_close: "490", timestamp: "2026-09-26T12:00:00Z", trade_status: "Normal", post_market_quote: { last_done: "510", timestamp: "2026-09-26T12:30:00Z" } }],
  };
  const refresher = new ServeLongbridgeSourceRefresher(
    { credentialReference: () => reference, accountIdentity: () => identity },
    () => ({ call: async (method: string) => {
      calls.push(method);
      if (options.abort) options.abort.abort();
      if (options.fail === method) throw new Error("CLI failed");
      const value = structuredClone(data[method]);
      if (options.regular && method === "quote.quote") (value as Record<string, unknown>[])[0].post_market_quote = null;
      return options.malformed === method ? {} : value;
    }, close: async () => { closes++; } }),
    async () => {
      identities++;
      return options.mismatch || (options.switchAccount && identities > 1) ? { ...identity, memberId: "456" } : identity;
    },
  );
  return { refresher, calls, closes: () => closes };
}

test("serve 完整读取以账户总额为主，行情只更新持仓明细", async () => {
  const f = fixture();
  const { snapshot } = await f.refresher.refresh(input);
  assert.equal(f.closes(), 1);
  assert.equal(snapshot.total.amount, "5000");
  assert.deepEqual(snapshot.longbridgeValuation, {
    basis: "reported", reportedTotal: { amount: "5000", currency: "USD" }, reportedAt: at,
  });
  assert.equal(snapshot.holdings.length, 2);
  assert.equal(snapshot.holdings.find(h => h.assetClass === "cash")?.marketValue, "4000");
  const stock = snapshot.holdings.find(h => h.symbol === "700.HK")!;
  assert.equal(stock.currentPrice?.amount, "510");
  assert.equal(stock.previousClose?.amount, "490");
  assert.equal(stock.sourceMarketValue?.amount, "130.56");
  assert.equal(stock.quoteEvidence?.quotedAt, "2026-09-26T12:30:00.000Z");
  assert.deepEqual(snapshot.exchangeRates[0], { baseCurrency: "HKD", quoteCurrency: "USD", rate: "0.128", source: "Longbridge 官方账户汇率", observedAt: at });
});

const assetReadMethods = ["trade.account_balance", "trade.stock_positions", "trade.fund_positions", "api.get", "quote.quote"] as const;

test("serve 各资产读取方法失败时直接抛错并关闭客户端", async () => {
  for (const method of assetReadMethods) {
    const f = fixture({ fail: method });
    await assert.rejects(f.refresher.refresh(input), /CLI|账户|列表|格式|字段/);
    assert.equal(f.closes(), 1);
  }
});

test("serve 各资产读取方法返回错误结构时不能当成空账户成功", async () => {
  for (const method of assetReadMethods) {
    const f = fixture({ malformed: method });
    await assert.rejects(f.refresher.refresh(input), /CLI|账户|列表|格式|字段/);
  }
});

test("不同账户拒绝读取 CLI 资产", async () => {
  const f = fixture({ mismatch: true });
  await assert.rejects(f.refresher.refresh(input), /CLI|账户|列表|格式|字段/);
  assert.deepEqual(f.calls, []);
});

test("CLI Normal 正确映射常规盘口径", async () => {
  const f = fixture({ regular: true });
  const { snapshot } = await f.refresher.refresh(input);
  const stock = snapshot.holdings.find(h => h.symbol === "700.HK")!;
  assert.equal(stock.currentPrice?.amount, "500");
  assert.equal(stock.quoteEvidence?.session, "regular");
});

test("读取中账户切换丢弃 CLI 结果", async () => {
  const f = fixture({ switchAccount: true });
  await assert.rejects(f.refresher.refresh(input), /CLI|账户|列表|格式|字段/);
});

test("serve 失败原快照不变", async () => {
  const before = structuredClone(source.snapshot);
  const f = fixture({ fail: "trade.account_balance" });
  await assert.rejects(f.refresher.refresh(input), /CLI failed/);
  assert.deepEqual(source.snapshot, before);
  assert.equal(f.closes(), 1);
});

test("取消刷新时关闭本次 serve", async () => {
  const controller = new AbortController();
  const f = fixture({ abort: controller });
  await assert.rejects(f.refresher.refresh({ ...input, signal: controller.signal }), { name: "AbortError" });
  assert.ok(f.closes() >= 1);
});

test("价格刷新只更新持仓明细，保留账户总额且不读取资产接口", async () => {
  const f = fixture();
  const full = await f.refresher.refresh(input);
  const g = fixture();
  const result = await g.refresher.refresh({ ...input, source: { ...source, snapshot: full.snapshot }, mode: "prices" });
  assert.equal(result.snapshot.total.amount, "5000");
  assert.equal(result.snapshot.holdings.find(h => h.symbol === "700.HK")?.sourceMarketValue?.amount, "130.56");
  assert.deepEqual(result.snapshot.longbridgeValuation, full.snapshot.longbridgeValuation);
  assert.deepEqual(g.calls, ["quote.quote"]);
});

test("授权预览复用 serve 完整快照与账户校验", async () => {
  const f = fixture();
  assert.equal((await f.refresher.readSnapshot(at)).total.amount, "5000");
  assert.equal(f.closes(), 1);
  const mismatched = fixture({ mismatch: true });
  await assert.rejects(mismatched.refresher.readSnapshot(at), /账户不一致/);
  assert.equal(mismatched.calls.length, 0);
});
