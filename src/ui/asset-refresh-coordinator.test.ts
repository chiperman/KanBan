import assert from "node:assert/strict";
import test from "node:test";

import { AssetRefreshCoordinator } from "./asset-refresh-coordinator";

const source = (status: "current" | "expired", error: string | null = null) => ({
  id: "alpha",
  kind: "longbridge",
  credentialAvailable: true,
  sync: {
    status,
    lastSuccessfulAt: "2026-11-30T00:00:00.000Z",
    lastAttemptAt: "2026-11-30T00:00:00.000Z",
    error,
    diagnostic: null,
  },
});

function coordinator() {
  return new AssetRefreshCoordinator({
    now: () => new Date("2026-11-30T00:00:00.000Z"),
    request: async () => ({ successCount: 1, failureCount: 0 }),
    schedule: () => undefined,
    cancel: () => undefined,
  });
}

test("expired source remains visible as an unresolved refresh issue without an error", () => {
  const instance = coordinator();
  instance.setSources([source("expired")]);

  assert.deepEqual(instance.failedSources().map(({ id }) => id), ["alpha"]);
});

test("current source is not reported as an unresolved refresh issue", () => {
  const instance = coordinator();
  instance.setSources([source("current")]);

  assert.deepEqual(instance.failedSources(), []);
});

test("自动全量未到周期时，手动来源刷新会在全量结束后重试", async () => {
  const calls: string[] = [];
  let finishAutomatic!: (report: { successCount: number; failureCount: number; skipped: "not-due" }) => void;
  const instance = new AssetRefreshCoordinator({
    now: () => new Date("2026-11-30T00:00:00.000Z"),
    request: async (intent) => {
      calls.push(intent.reason);
      if (calls.length === 1) {
        return await new Promise(resolve => { finishAutomatic = resolve; });
      }
      return { successCount: 1, failureCount: 0 };
    },
    schedule: () => undefined,
    cancel: () => undefined,
  });

  const automatic = instance.register({
    attemptedAt: null,
    sources: [source("current")],
    visible: true,
    focused: true,
    pageEntry: true,
  });
  const manual = instance.request({ reason: "manual-source", sourceId: "alpha" });
  finishAutomatic({ successCount: 0, failureCount: 0, skipped: "not-due" });

  await automatic;
  await manual;
  assert.deepEqual(calls, ["page-entry", "manual-source"]);
  assert.equal(instance.sourceStatus("alpha").state, "success");
});

test("自动全量覆盖目标来源成功时，手动来源请求复用结果", async () => {
  const calls: string[] = [];
  let finishAutomatic!: (report: {
    successCount: number;
    failureCount: number;
    sourceResults: [{ sourceId: string; outcome: "success" }];
  }) => void;
  const instance = new AssetRefreshCoordinator({
    now: () => new Date("2026-11-30T00:00:00.000Z"),
    request: async (intent) => {
      calls.push(intent.reason);
      if (calls.length === 1) {
        return await new Promise(resolve => { finishAutomatic = resolve; });
      }
      throw new Error("不应重复刷新");
    },
    schedule: () => undefined,
    cancel: () => undefined,
  });
  const automatic = instance.register({
    attemptedAt: null,
    sources: [source("current")],
    visible: true,
    focused: true,
    pageEntry: true,
  });
  const manual = instance.request({ reason: "manual-source", sourceId: "alpha" });
  finishAutomatic({
    successCount: 1,
    failureCount: 0,
    sourceResults: [{ sourceId: "alpha", outcome: "success" }],
  });
  await automatic;
  await manual;
  assert.deepEqual(calls, ["page-entry"]);
  assert.equal(instance.sourceStatus("alpha").state, "success");
});

test("自动全量未覆盖目标来源成功时，手动来源请求只重试目标来源", async () => {
  const calls: string[] = [];
  let finishAutomatic!: (report: {
    successCount: number;
    failureCount: number;
    sourceResults: [
      { sourceId: string; outcome: "success" },
      { sourceId: string; outcome: "failure" },
    ];
  }) => void;
  const instance = new AssetRefreshCoordinator({
    now: () => new Date("2026-11-30T00:00:00.000Z"),
    request: async (intent) => {
      calls.push(intent.reason === "manual-source" ? intent.sourceId : intent.reason);
      if (calls.length === 1) return await new Promise(resolve => { finishAutomatic = resolve; });
      return { successCount: 1, failureCount: 0, sourceResults: [{ sourceId: "alpha", outcome: "success" as const }] };
    },
    schedule: () => undefined,
    cancel: () => undefined,
  });
  const automatic = instance.register({
    attemptedAt: null,
    sources: [source("current"), { ...source("current"), id: "beta" }],
    visible: true,
    focused: true,
    pageEntry: true,
  });
  const manual = instance.request({ reason: "manual-source", sourceId: "beta" });
  finishAutomatic({
    successCount: 1,
    failureCount: 1,
    sourceResults: [
      { sourceId: "alpha", outcome: "success" },
      { sourceId: "beta", outcome: "failure" },
    ],
  });
  await automatic;
  await manual;
  assert.deepEqual(calls, ["page-entry", "beta"]);
  assert.equal(instance.sourceStatus("beta").state, "success");
});

test("自动全量部分失败时，手动全量请求重新执行", async () => {
  const calls: string[] = [];
  let finishAutomatic!: (report: { successCount: number; failureCount: number }) => void;
  const instance = new AssetRefreshCoordinator({
    now: () => new Date("2026-11-30T00:00:00.000Z"),
    request: async (intent) => {
      calls.push(intent.reason);
      if (calls.length === 1) return await new Promise(resolve => { finishAutomatic = resolve; });
      return { successCount: 2, failureCount: 0 };
    },
    schedule: () => undefined,
    cancel: () => undefined,
  });
  const automatic = instance.register({
    attemptedAt: null,
    sources: [source("current")],
    visible: true,
    focused: true,
    pageEntry: true,
  });
  const manual = instance.request({ reason: "manual-global" });
  finishAutomatic({ successCount: 1, failureCount: 1 });
  await automatic;
  await manual;
  assert.deepEqual(calls, ["page-entry", "manual-global"]);
});
