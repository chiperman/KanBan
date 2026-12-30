import assert from "node:assert/strict";
import test from "node:test";

import { inspectPositions } from "../../../plugins/tzzb/src/positions";
import { parseTzzbSnapshot } from "./tzzb-client";
import { tzzbQuoteSymbols } from "@/domain/tzzb-holdings";
import { previewIssues, type TzzbSnapshot, type TzzbStatus } from "@/shared/tzzb-preview";
import { sourceRecoveryAction, sourceSummaryStatus, sourceSyncStatus } from "@/ui/asset-source-status";
import { assetRefreshSummary } from "@/ui/asset-refresh-summary";
import { tzzbDisplaySource, applyTzzbQuotes, tzzbPriorDay } from "@/ui/tzzb-sources";
import { tzzbPrivateMask, tzzbPrivateText } from "@/ui/tzzb-privacy";

const account = {
  id: "account", name: "华林证券普通账户", named: true, sync: new Date(Date.now() - 60_000).toISOString(),
};

function snapshot(overrides: Partial<TzzbSnapshot> = {}): TzzbSnapshot {
  return {
    brokerNamed: true, syncedAt: Date.now() - 60_000, asset: "1000", market: "800", available: "200",
    holdings: [{ code: "600000", name: "浦发银行", quantity: "10", price: "80", cost: "70", value: "800", profit: "100" }],
    holdingsCheck: { status: "verified", issues: [], reportedRows: 1 },
    ...overrides,
  };
}

function status(overrides: Partial<TzzbStatus> = {}): TzzbStatus {
  const now = Date.now();
  return {
    connected: true, running: null, issue: null, lastSuccessfulAt: now, lastAttemptAt: now,
    nextReadAt: now + 60_000, renewedAt: null, refreshUntil: now + 86_400_000, snapshot: snapshot(),
    ...overrides,
  };
}

test("同花顺原始负数总资产保留，空仓列表可核对，不以零替换", () => {
  const result = inspectPositions({
    fundKey: "account", totalAsset: "-123.45", totalMarketValue: "0", availableFunds: "-5", holdings: [],
  }, account);
  assert.equal(result.complete, true);
  assert.equal(result.snapshot?.asset, "-123.45");
  assert.equal(result.snapshot?.holdingsCheck.status, "verified");
  assert.equal(result.snapshot?.holdings.length, 0);
});

test("总资产可信但持仓市值不符时保留原始金额并标记明细未核对", () => {
  const result = inspectPositions({
    fundKey: "account", totalAsset: "1000", totalMarketValue: "900", availableFunds: "100",
    holdings: [{ stockName: "浦发银行", stockCode: "600000", holdQuantity: "10", currentPrice: "80", marketValue: "800" }],
  }, account);
  assert.equal(result.complete, false);
  assert.equal(result.snapshot?.asset, "1000");
  assert.equal(result.snapshot?.market, "900");
  assert.equal(result.snapshot?.holdings[0].value, "800");
  assert.deepEqual(result.snapshot?.holdingsCheck, {
    status: "unverified", issues: ["market-total"], reportedRows: 1,
  });
});

test("缺少有效同步时间时不形成可信账本快照", () => {
  const result = inspectPositions({
    fundKey: "account", totalAsset: "1000", totalMarketValue: "0", holdings: [],
  }, { ...account, sync: null });
  assert.equal(result.complete, false);
  assert.equal(result.snapshot, undefined);
});

test("宿主只接受白名单字段并保留负数总资产与空仓明细", () => {
  const parsed = parseTzzbSnapshot({
    brokerNamed: true, syncedAt: Date.now() - 60_000, asset: "-10", market: "0", available: null,
    holdings: [], holdingsCheck: { status: "verified", issues: [], reportedRows: 0 },
  });
  assert.equal(parsed.asset, "-10");
  assert.equal(parsed.holdings.length, 0);
  assert.throws(() => parseTzzbSnapshot({
    brokerNamed: true, syncedAt: Date.now(), asset: "10", market: "0", available: null, holdings: [],
    holdingsCheck: { status: "verified", issues: ["market-total"], reportedRows: 0 },
  }));
  assert.throws(() => parseTzzbSnapshot({
    brokerNamed: true, syncedAt: null, asset: "10", market: "0", available: null, holdings: [],
    holdingsCheck: { status: "verified", issues: [], reportedRows: 0 },
  }));
});

test("展示层保留账本总资产，不把不可信持仓作为已核对或估值输入", () => {
  const source = tzzbDisplaySource({ id: "manual", accountId: "manual-account" }, status());
  assert.ok(source);
  assert.equal(source.snapshot.total.amount, "1000");
  assert.equal(source.snapshot.holdings[0].marketValue, "800");
  assert.equal(source.snapshot.holdings[0].valuation.status, "valued");

  const mismatch = tzzbDisplaySource({ id: "manual", accountId: "manual-account" }, status({
    issue: "holdingMismatch",
    snapshot: snapshot({ holdingsCheck: { status: "unverified", issues: ["market-total"], reportedRows: 1 } }),
  }));
  assert.ok(mismatch);
  assert.equal(mismatch.snapshot.total.amount, "1000");
  assert.equal(mismatch.snapshot.holdings[0].marketValue, null);
  assert.equal(mismatch.snapshot.holdings[0].valuation.status, "unvalued");
  assert.equal(tzzbQuoteSymbols(mismatch.tzzb).length, 0);
  assert.equal(mismatch.sync.diagnostic?.code, "tzzb:holdingMismatch");
});

test("长桥报价只写入独立估值，不改原账本总资产或持仓金额", () => {
  const source = tzzbDisplaySource({ id: "manual", accountId: "manual-account" }, status());
  assert.ok(source);
  const quote = {
    symbol: "600000.SH", last_done: "90", timestamp: new Date(Date.now() + 1000).toISOString(),
    trade_session: "Intraday",
  };
  const live = applyTzzbQuotes(source, new Map([[quote.symbol, {
    quote, observedAt: new Date(Date.now() + 1000).toISOString(),
  }]]));
  assert.equal(live.snapshot.total.amount, "1000");
  assert.equal(live.snapshot.holdings[0].marketValue, "800");
  assert.equal(live.quoteValuation?.estimatedTotal, "1100");
  assert.equal(live.quoteValuation?.market, "900");
  assert.equal(live.quoteValuation?.holdings[0].marketValue, "900");
  assert.equal(live.quoteValuation?.applied, 1);

  const mismatch = tzzbDisplaySource({ id: "manual", accountId: "manual-account" }, status({
    issue: "holdingMismatch",
    snapshot: snapshot({ holdingsCheck: { status: "unverified", issues: ["market-total"], reportedRows: 1 } }),
  }));
  assert.ok(mismatch);
  assert.equal(applyTzzbQuotes(mismatch, new Map([[quote.symbol, {
    quote, observedAt: new Date(Date.now() + 1000).toISOString(),
  }]])), mismatch);
});

test("跨日旧数据、授权失效和持仓差异在状态层给出明确原因与恢复动作", () => {
  const staleSnapshot = snapshot({ syncedAt: Date.parse("2026-12-29T15:00:00+08:00") });
  assert.equal(tzzbPriorDay(staleSnapshot, Date.parse("2026-12-30T09:00:00+08:00")), true);
  const stale = tzzbDisplaySource({ id: "manual", accountId: "manual-account" }, status({
    snapshot: staleSnapshot, lastSuccessfulAt: Date.parse("2026-12-30T09:00:00+08:00"),
    lastAttemptAt: Date.parse("2026-12-30T09:00:00+08:00"),
  }));
  assert.ok(stale);
  assert.equal(stale.sync.error, previewIssues.stale);
  assert.equal(sourceSummaryStatus(stale).label, "待更新");
  assert.match(sourceSyncStatus(stale)?.label ?? "", /当前显示/);

  const auth = tzzbDisplaySource({ id: "manual", accountId: "manual-account" }, status({
    issue: "reauthorize",
  }));
  assert.ok(auth);
  assert.equal(sourceSummaryStatus(auth).label, "授权失效");
  assert.equal(sourceRecoveryAction(auth).label, "重新授权");

  const mismatch = tzzbDisplaySource({ id: "manual", accountId: "manual-account" }, status({
    issue: "holdingMismatch",
    snapshot: snapshot({ holdingsCheck: { status: "unverified", issues: ["market-total"], reportedRows: 1 } }),
  }));
  assert.ok(mismatch);
  assert.equal(sourceSummaryStatus(mismatch).label, "持仓待核对");
  assert.match(sourceSyncStatus(mismatch)?.label ?? "", /明细未通过核对/);

  const network = tzzbDisplaySource({ id: "manual", accountId: "manual-account" }, status({
    issue: "network",
  }));
  assert.ok(network);
  assert.equal(sourceSummaryStatus(network).label, "同步失败");
  assert.match(sourceSyncStatus(network)?.label ?? "", /网络连接异常/);
  assert.match(sourceSyncStatus(network)?.label ?? "", /当前显示/);
  assert.deepEqual(sourceRecoveryAction(network), {
    label: "查看并重试", href: "/asset-sources/tzzb?from=assets",
  });
  assert.equal(assetRefreshSummary([network], "2099-01-01", []).rows[0]?.reason, "网络连接异常");
});

test("隐私遮罩覆盖数量、比例等文本值", () => {
  assert.equal(tzzbPrivateText("123.45", false), tzzbPrivateMask);
  assert.equal(tzzbPrivateText("123.45", true), "123.45");
  assert.equal(tzzbPrivateText("10%", false), tzzbPrivateMask);
});
