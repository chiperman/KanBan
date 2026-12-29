import assert from "node:assert/strict";
import { test } from "node:test";
import type { AssetHolding } from "@/domain/assets";
import type { WorkbenchSource } from "@/domain/asset-sources";
import { buildTotalValuation } from "@/domain/valuation";
import { createHoldingSearch } from "../asset-holding-display";
import { groupPositions, holdingFocus, positionsFor, share } from "./model";

const day = "2026-01-01";
const time = day + "T01:00:00Z";
const usd = (amount: string) => ({ amount, currency: "USD" });

function stock(quantity: string, costPrice: string | null): AssetHolding {
  return {
    symbol: "NVDA.US", name: "NVIDIA", assetClass: "securities", quantity, currency: "USD",
    currentPrice: usd("100"), marketValue: quantity + "00", sourceMarketValue: null, costPrice,
    valuation: { status: "valued", priceSource: "fixture", pricedAt: time },
    platformProfit: null, changePercent: null,
  };
}

function source(id: string, ...holdings: AssetHolding[]): WorkbenchSource {
  return {
    id, accountId: id, label: id, displayName: id, kind: "longbridge",
    sync: { status: "current", lastSuccessfulAt: time, lastAttemptAt: time, error: null },
    snapshot: { total: usd("16000"), holdings, exchangeRates: [], syncedAt: time,
      coverage: { status: "complete", totalIsAuthoritative: true, products: [], unexplainedValue: null, excludedPositiveAccounts: [] } },
  };
}

const first = source("alpha", stock("200", "80"));
const second = source("beta", stock("60", "93"));
const positions = (...sources: WorkbenchSource[]) => positionsFor(sources, [], day, "USD");

test("合计和分户复用同一估值与数量加权成本，两个占比分母独立", () => {
  const [all] = groupPositions(positions(first, second));
  const focus = holdingFocus(all, all);
  assert.deepEqual(focus.selected, { kind: "all" });
  assert.deepEqual([all.quantity, all.value, all.cost, all.profit], ["260", "26000", "83", "4420"]);
  const { current } = holdingFocus(all, all, { kind: "account", id: second.id });
  assert.deepEqual([current.quantity, current.value, current.cost, current.profit], ["60", "6000", "93", "420"]);
  assert.equal(share(current.value, all.value)?.label, "23.1%");
  const portfolio = buildTotalValuation([first, second], "USD", "source");
  assert.equal(share(current.value, portfolio.amount)?.label, "18.8%");
  assert.equal(share(current.value, null), null);
  assert.equal(share(current.value, "0"), null);
});

test("从账户、搜索或多选进入保留分布，显式选择可切回合计", () => {
  const rows = positions(first, second, source("third", stock("40", "90")));
  const [all] = groupPositions(rows);
  const match = createHoldingSearch("nvda beta");
  const [entry] = groupPositions(rows.filter(row => match(row.holding, row.source)));
  const single = holdingFocus(all, entry);
  assert.deepEqual(single.selected, { kind: "account", id: second.id });
  assert.equal(single.accounts.length, 3);
  assert.equal(single.current.quantity, "60");
  const [partial] = groupPositions(rows.slice(0, 2));
  assert.equal(holdingFocus(all, partial).selected.kind, "filtered");
  assert.equal(holdingFocus(all, partial).current.quantity, "260");
  assert.equal(holdingFocus(all, partial, { kind: "all" }).current.quantity, "300");
  assert.equal(holdingFocus(entry, entry, { kind: "account", id: "third" }).current.quantity, "60");
});

test("同账户的多个分区只算一个账户，部分匹配不扩大到整个账户", () => {
  const rows = positions(source("one", stock("2", "1"), stock("1", "4")));
  const [all] = groupPositions(rows);
  const [entry] = groupPositions(rows.slice(0, 1));
  const focus = holdingFocus(all, entry);
  assert.equal(focus.accounts.length, 1);
  assert.equal(focus.accounts[0].cost, "2");
  assert.equal(focus.current.quantity, "2");
  assert.equal(focus.selected.kind, "filtered");
});

test("缺成本、缺单价、不同报价与零成本分别处理", () => {
  const [missing] = groupPositions(positions(first, source("other", stock("1", null))));
  assert.equal(missing.cost, null);
  assert.equal(missing.profit, null);
  const [free] = groupPositions(positions(source("free", stock("1", "0"))));
  assert.equal(free.cost, "0");
  assert.equal(free.profit, "100");
  const [unknown] = groupPositions(positions(first, source("unknown", {
    ...stock("2", "50"), marketValue: null, currentPrice: null, valuation: { status: "quote-unavailable", reason: "无报价" },
  })));
  assert.equal(unknown.price, null);
  assert.equal(unknown.value, null);
  assert.equal(unknown.profit, null);
  const [different] = groupPositions(positions(first, source("other", {
    ...stock("1", "90"), currentPrice: usd("99"), marketValue: "99", sourceMarketValue: usd("98"),
  })));
  assert.equal(different.price, null);
  assert.equal(different.value, "20098");
});

test("平台、类别、计价单位和明确身份不同不归并，手工余额不生造数量", () => {
  const item = stock("1", "80");
  const rows = positions(first, { ...second, kind: "binance" }, source("c",
    { ...item, currency: "HKD" }, { ...item, assetClass: "crypto" },
    { ...item, economicAssetKey: "contract-1" }, { ...item, economicAssetKey: "contract-2" }));
  assert.equal(groupPositions(rows).length, 6);
  const manual = { ...source("reserve"), kind: "manual" } as const;
  assert.deepEqual(positions(manual), []);
  const [balance] = groupPositions(positionsFor([manual], [{
    day, sourceId: manual.id, recordedAt: time, amount: "50", currency: "USD",
  }], day, "USD"));
  assert.deepEqual([balance.value, balance.quantity, balance.cost, balance.price], ["50", null, null, null]);
});
