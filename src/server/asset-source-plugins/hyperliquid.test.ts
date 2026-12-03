import assert from "node:assert/strict";
import test from "node:test";

import { HyperliquidSpotReader, normalizeAddress } from "../../../plugins/hyperliquid/src/hyperliquid";
import type { HyperliquidInfoClient } from "../../../plugins/hyperliquid/src/hyperliquid";
import { assertPluginSnapshot } from "@/server/asset-source-plugins/snapshot-validation";

const ADDRESS = "0xAbCdEf0123456789aBcDeF0123456789AbCdEf01";
const OBSERVED_AT = "2026-12-03T10:00:00.000Z";

const tokens = [
  { index: 0, name: "USDC", fullName: null },
  { index: 1, name: "PURR", fullName: "Purr" },
  { index: 150, name: "HYPE", fullName: "Hyperliquid" },
  { index: 200, name: "NOQUOTE", fullName: null },
  { index: 201, name: "OTHERQ", fullName: null },
];

/** 与真实接口一致：行情数组比 universe 长，下标并不对应，只能按 coin 名称配对。 */
function fakeClient(overrides: Partial<HyperliquidInfoClient> = {}, calls: string[] = []): HyperliquidInfoClient {
  return {
    async getSpotBalances({ user }) {
      calls.push(`balances:${user}`);
      return { balances: [
        { coin: "USDC", token: 0, total: "100.5" },
        { coin: "HYPE", token: 150, total: "2" },
        { coin: "PURR", token: 1, total: "10" },
        { coin: "NOQUOTE", token: 200, total: "5" },
        { coin: "OTHERQ", token: 201, total: "1" },
        { coin: "DUST", token: 999, total: "0" },
      ] };
    },
    async getSpotAssetContexts() {
      calls.push("contexts");
      return [
        { tokens, universe: [
          { name: "PURR/USDC", isCanonical: true, tokens: [1, 0] },
          { name: "@107", isCanonical: false, tokens: [150, 0] },
          { name: "@300", isCanonical: false, tokens: [150, 268] },
          { name: "@301", isCanonical: false, tokens: [200, 0] },
          { name: "@302", isCanonical: false, tokens: [201, 268] },
        ] },
        [
          { coin: "@107", midPx: "30.25" },
          { coin: "@1", midPx: "999" },
          { coin: "PURR/USDC", midPx: "0.2" },
          { coin: "@300", midPx: "0.5" },
          { coin: "@301", midPx: null },
          { coin: "@302", midPx: "3" },
        ],
      ];
    },
    ...overrides,
  };
}

test("现货余额按 USDC 交易对估值，行情按名称配对且忽略零余额", async () => {
  const calls: string[] = [];
  const snapshot = await new HyperliquidSpotReader(fakeClient({}, calls)).read(JSON.stringify({ address: ADDRESS }), OBSERVED_AT);
  assertPluginSnapshot(snapshot);
  assert.deepEqual(calls, [`balances:${ADDRESS.toLowerCase()}`, "contexts"]);
  assert.deepEqual(snapshot.holdings.map(({ symbol }) => symbol), ["USDC", "HYPE", "PURR", "NOQUOTE", "OTHERQ"]);
  const hype = snapshot.holdings[1];
  assert.equal(hype.name, "Hyperliquid");
  assert.equal(hype.currentPrice?.amount, "30.25");
  assert.equal(hype.marketValue, "60.5");
  assert.equal(snapshot.holdings[0].marketValue, "100.5");
  assert.equal(snapshot.holdings[2].marketValue, "2");
  assert.equal(snapshot.total.amount, "163");
  assert.equal(snapshot.syncedAt, OBSERVED_AT);
});

test("没有 USDC 报价的代币保留数量并标为未估值，不计入总额", async () => {
  const snapshot = await new HyperliquidSpotReader(fakeClient()).read(JSON.stringify({ address: ADDRESS }), OBSERVED_AT);
  for (const symbol of ["NOQUOTE", "OTHERQ"]) {
    const holding = snapshot.holdings.find((item) => item.symbol === symbol)!;
    assert.equal(holding.valuation.status, "unvalued");
    assert.equal(holding.marketValue, null);
    assert.equal(holding.currentPrice, null);
  }
  assert.equal(snapshot.holdings.find((item) => item.symbol === "NOQUOTE")?.quantity, "5");
});

test("行情接口失败时余额仍然可见，只有 USDC 按 1 估值", async () => {
  const reader = new HyperliquidSpotReader(fakeClient({
    async getSpotAssetContexts() { throw new Error("network down"); },
  }));
  const snapshot = await reader.read(JSON.stringify({ address: ADDRESS }), OBSERVED_AT);
  assertPluginSnapshot(snapshot);
  assert.equal(snapshot.holdings.length, 5);
  assert.deepEqual(snapshot.holdings.filter(({ valuation }) => valuation.status === "valued").map(({ symbol }) => symbol), ["USDC"]);
  assert.equal(snapshot.total.amount, "100.5");
});

test("余额接口失败不会伪造空账户", async () => {
  const reader = new HyperliquidSpotReader(fakeClient({
    async getSpotBalances() { throw new Error("HTTP 500"); },
  }));
  await assert.rejects(reader.read(JSON.stringify({ address: ADDRESS }), OBSERVED_AT), /HTTP 500/);
});

test("已取消的请求直接终止，不返回部分快照", async () => {
  const controller = new AbortController();
  const reader = new HyperliquidSpotReader(fakeClient({
    async getSpotAssetContexts() { controller.abort(); throw new Error("aborted"); },
  }));
  await assert.rejects(reader.read(JSON.stringify({ address: ADDRESS }), OBSERVED_AT, controller.signal));
});

test("多个交易对同时存在时优先使用官方（canonical）交易对", async () => {
  const base = fakeClient();
  const reader = new HyperliquidSpotReader({
    ...base,
    async getSpotAssetContexts() {
      return [
        { tokens, universe: [
          { name: "@400", isCanonical: false, tokens: [1, 0] },
          { name: "PURR/USDC", isCanonical: true, tokens: [1, 0] },
        ] },
        [{ coin: "@400", midPx: "9" }, { coin: "PURR/USDC", midPx: "0.2" }],
      ];
    },
  });
  const snapshot = await reader.read(JSON.stringify({ address: ADDRESS }), OBSERVED_AT);
  assert.equal(snapshot.holdings.find(({ symbol }) => symbol === "PURR")?.currentPrice?.amount, "0.2");
});

test("授权预览只保存规范化的公开地址，并声明只读权限", async () => {
  const authorization = await new HyperliquidSpotReader(fakeClient()).authorize(` ${ADDRESS} `, OBSERVED_AT);
  assert.equal(authorization.credentials, JSON.stringify({ address: ADDRESS.toLowerCase() }));
  assert.deepEqual(authorization.permissions, ["public-address", "market-data"]);
  assert.match(authorization.account.id, /^hyperliquid:[0-9a-f]{12}$/);
  assert.match(authorization.account.label, /0xabcd…ef01/);
  assert.equal(authorization.investmentBookId, "crypto");
  assert.equal(authorization.snapshot.holdings.length, 5);
  assert.equal(JSON.stringify(authorization).includes("privateKey"), false);
});

test("无效地址与损坏的配置在请求前被拒绝", async () => {
  const calls: string[] = [];
  const reader = new HyperliquidSpotReader(fakeClient({}, calls));
  for (const value of ["", "0x123", "abcdef0123456789abcdef0123456789abcdef01", `${ADDRESS}00`, null, 5]) {
    assert.throws(() => normalizeAddress(value), /公开地址/);
    await assert.rejects(reader.authorize(value, OBSERVED_AT), /公开地址/);
  }
  await assert.rejects(reader.read("not json", OBSERVED_AT), /配置格式无效/);
  await assert.rejects(reader.read(JSON.stringify({ address: "0x1" }), OBSERVED_AT), /配置格式无效/);
  assert.deepEqual(calls, []);
});
