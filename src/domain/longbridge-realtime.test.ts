import assert from "node:assert/strict";
import test from "node:test";

import { applyLongbridgeRealtimeQuotes, type LongbridgeRealtimeQuote } from "@/domain/longbridge-realtime";
import type { AssetSourceSummary } from "@/server/ports";

function applyQuote(source: AssetSourceSummary, quote: LongbridgeRealtimeQuote, observedAt = "2026-09-22T02:00:00Z") {
  return applyLongbridgeRealtimeQuotes(source, new Map([[quote.symbol, { quote, observedAt }]]));
}

test("真实 serve RFC3339 时间和各交易时段映射正确，并拒绝过期行情", () => {
  for (const [trade_session, session] of [["Intraday", "regular"], ["Pre", "pre-market"], ["Post", "post-market"], ["Overnight", "overnight"], [3, "overnight"]] as const) {
    const current = source();
    const updated = applyQuote(current, {
      symbol: "AAPL.US", last_done: "450", trade_session,
      timestamp: "2026-09-22T20:01:00+00:00",
    }, "2026-09-22T20:02:00Z");
    assert.equal(updated.snapshot.holdings[0].quoteEvidence?.quotedAt, "2026-09-22T20:01:00.000Z");
    assert.equal(updated.snapshot.holdings[0].quoteEvidence?.session, session);
    assert.equal(updated.snapshot.holdings[0].previousClose, null);
    assert.equal(updated.snapshot.holdings[0].changePercent, null);
    const stale = applyQuote(updated, {
      symbol: "AAPL.US", last_done: "1", timestamp: "2026-09-22T15:59:00-04:00", trade_session: "Intraday",
    });
    assert.equal(stale, updated);
    assert.equal(current.snapshot.total.amount, "1000");
  }
});

test("缺少成交时间的消息不能将旧报价伪装成当前行情", () => {
  const current = source();
  assert.equal(applyQuote(current, { symbol: "AAPL.US", last_done: "1", timestamp: "invalid" }), current);
});

function source(): AssetSourceSummary {
  return {
    id: "longbridge",
    kind: "longbridge",
    label: "长桥",
    accountId: "account",
    permissions: ["account", "positions", "market-data"],
    credentialReference: "macos-keychain:longbridge",
    lifecycle: "connected",
    sync: {
      status: "current",
      lastSuccessfulAt: "2026-09-22T01:00:00.000Z",
      lastAttemptAt: "2026-09-22T01:00:00.000Z",
      error: null,
    },
    snapshot: {
      total: { amount: "1000", currency: "USD" },
      exchangeRates: [],
      syncedAt: "2026-09-22T01:00:00.000Z",
      holdings: [{
        symbol: "AAPL.US",
        name: "Apple",
        quantity: "2",
        currency: "USD",
        assetClass: "securities",
        currentPrice: { amount: "400", currency: "USD" },
        previousClose: { amount: "400", currency: "USD" },
        marketValue: "800",
        sourceMarketValue: { amount: "800", currency: "USD" },
        valuation: { status: "valued", priceSource: "Longbridge 行情", pricedAt: "2026-09-22T01:00:00.000Z" },
        costPrice: "300",
        platformProfit: "200",
        changePercent: "0",
      }, {
        symbol: "CASH.USD", name: "账户现金", quantity: "200", currency: "USD", assetClass: "cash",
        currentPrice: { amount: "1", currency: "USD" }, marketValue: "200",
        sourceMarketValue: { amount: "200", currency: "USD" },
        valuation: { status: "valued", priceSource: "Longbridge 账户现金总额", pricedAt: "2026-09-22T01:00:00.000Z" },
        costPrice: null, platformProfit: null, changePercent: null,
      }],
    },
  };
}

test("实时行情只覆盖内存快照并重新计算市值和浮动盈亏", () => {
  const updated = applyQuote(source(), {
    symbol: "AAPL.US",
    last_done: "450",
    prev_close: "420",
    timestamp: "1790038800",
  }, "2026-09-22T02:00:00.000Z");
  const holding = updated.snapshot.holdings[0];
  assert.equal(holding.marketValue, "900");
  assert.equal(holding.platformProfit, "300");
  assert.equal(holding.changePercent, "7.1428571428571428");
  assert.equal(updated.snapshot.total.amount, "1100");
  assert.equal(updated.snapshot.longbridgeValuation?.reportedTotal.amount, "1000");
  assert.equal(updated.snapshot.longbridgeValuation?.basis, "latest-quotes");
  assert.equal(holding.quoteEvidence?.freshness, "current");
  const next = applyQuote(updated, {
    symbol: "AAPL.US",
    last_done: "460",
    timestamp: "1790039460",
  }, "2026-09-22T02:10:00.000Z");
  assert.equal(next.snapshot.holdings[0].marketValue, "920");
  assert.equal(next.snapshot.total.amount, "1120");

  const portfolio = source();
  const first = portfolio.snapshot.holdings[0];
  portfolio.snapshot.holdings.push({ ...first }, { ...first, symbol: "MSFT.US" });
  const observedAt = "2026-09-22T02:10:00Z";
  const batch = applyLongbridgeRealtimeQuotes(portfolio, new Map([
    ["MSFT.US", { observedAt, quote: { symbol: "MSFT.US", last_done: "380", timestamp: observedAt } }],
    ["AAPL.US", { observedAt, quote: { symbol: "AAPL.US", last_done: "450", timestamp: observedAt } }],
  ]));
  assert.equal(batch.snapshot.total.amount, "1160");
  assert.deepEqual(batch.snapshot.holdings.map(row => row.marketValue), ["900", "200", "900", "760"]);
  assert.equal(portfolio.snapshot.holdings[0].marketValue, "800");
});

test("旧行情不会覆盖新行情", () => {
  const current = source();
  current.snapshot.holdings[0].quoteEvidence = {
    session: "regular",
    quotedAt: "2026-09-22T02:00:00.000Z",
    observedAt: "2026-09-22T02:00:00.000Z",
    freshness: "current",
    delivery: "unknown",
    provider: { name: "longbridge", tradeStatus: "NORMAL" },
  };
  const updated = applyQuote(current, {
    symbol: "AAPL.US",
    last_done: "1",
    timestamp: "1790035200",
  });
  assert.equal(updated.snapshot.holdings[0].currentPrice?.amount, "400");
});
