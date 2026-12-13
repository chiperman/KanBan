import assert from "node:assert/strict";
import test from "node:test";

import { ReadOnlyFormalSettlementSourceCapture } from "./formal-daily-settlement";
import type {
  AssetSnapshot,
  AssetSourceRefresher,
  AssetSourceSummary,
  AssetSources,
  Clock,
  SecretStore,
} from "@/server/ports";

const APP_NOW = "2026-01-01T00:00:00.000Z";
const ATTEMPTED_AT = "2026-11-30T00:00:00.000Z";

function source(): AssetSourceSummary {
  const snapshot: AssetSnapshot = {
    total: { amount: "1", currency: "USD" },
    holdings: [],
    exchangeRates: [],
    syncedAt: ATTEMPTED_AT,
  };
  return {
    id: "longbridge-source",
    kind: "longbridge",
    label: "长桥来源",
    accountId: "account-one",
    permissions: [],
    credentialReference: "opaque-reference",
    snapshot,
    sync: {
      status: "current",
      lastSuccessfulAt: ATTEMPTED_AT,
      lastAttemptAt: ATTEMPTED_AT,
      error: null,
    },
  };
}

function secrets(): SecretStore {
  return {
    async put() { return "unused"; },
    async get() { return "credentials"; },
    async replace() {},
    async remove() {},
  };
}

test("正式日结来源租约的时间沿用应用时钟", async () => {
  const value = source();
  const leaseTimes: string[] = [];
  const sources: AssetSources = {
    async list() { return [value]; },
    async replaceAll() { assert.fail("正式日结来源采集不应替换来源"); },
    async update() { assert.fail("正式日结来源采集不应更新来源"); },
    refreshGuard: {
      async claim(input) {
        leaseTimes.push(input.now);
        return true;
      },
      async readOwned(input) {
        leaseTimes.push(input.now);
        return input.sourceId === value.id ? value : undefined;
      },
      async commit() { return true; },
      async release(input) {
        leaseTimes.push(input.now);
      },
    },
  };
  const refresher: AssetSourceRefresher = {
    async refresh() {
      assert.deepEqual(leaseTimes, [APP_NOW, APP_NOW, APP_NOW]);
      return { snapshot: value.snapshot };
    },
  };
  const clock: Clock = { now: () => new Date(APP_NOW) };
  const capture = new ReadOnlyFormalSettlementSourceCapture(
    secrets(),
    refresher,
    clock,
    1_000,
    sources,
  );

  assert.deepEqual(await capture.capture({ source: value, attemptedAt: ATTEMPTED_AT }), value.snapshot);
  assert.deepEqual(leaseTimes, [APP_NOW, APP_NOW, APP_NOW, APP_NOW, APP_NOW]);
});
