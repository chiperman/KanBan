import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import test from "node:test";

import { DatabaseAssetSourceConnections, DatabaseAssetSourceLifecycle } from "@/server/source-connections";
import type { DashboardDatabase } from "@/server/persistence/contracts";
import type { AssetFullRefreshState, AssetSourceSummary, Clock, EvmWatchAuthorizationResult, SecretStore } from "@/server/ports";
import type { TransactionalSecretStore } from "@/server/credentials/secret-store";
import { SqliteDashboardDatabase } from "@/server/persistence/sqlite-database";
import { archiveDailyAsset, dailyAssetQuery, LONG_BRIDGE_DAILY_PATH, removeArchivedDailyAssets } from "@/server/asset-sources/longbridge-daily-assets";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { analyzeInvestmentBook } from "@/domain/investment-books";

const evmAuthorization = (credentials: string): EvmWatchAuthorizationResult => ({
  credentials,
  chain: "ethereum",
  permissions: ["public-address"],
  account: { id: "ethereum:test", label: "Ethereum 观察钱包" },
  snapshot: source().snapshot,
});

function source(): AssetSourceSummary {
  return {
    id: "ethereum",
    kind: "evm-watch-ethereum",
    label: "Ethereum 观察钱包",
    accountId: "ethereum:test",
    permissions: ["public-address"],
    credentialReference: "secret-reference",
    sync: {
      status: "current",
      lastSuccessfulAt: "2026-09-20T00:00:00.000Z",
      lastAttemptAt: "2026-09-20T00:00:00.000Z",
      error: null,
    },
    snapshot: {
      total: { amount: "100", currency: "USD" },
      holdings: [{
        symbol: "ETH",
        name: "Ethereum",
        sourceAsset: "evm:1:native",
        quantity: "0.05",
        currency: "USD",
        assetClass: "crypto",
        currentPrice: { amount: "2000", currency: "USD" },
        marketValue: "100",
        sourceMarketValue: { amount: "100", currency: "USD" },
        valuation: {
          status: "valued",
          priceSource: "CoinGecko",
          pricedAt: "2026-09-20T00:00:00.000Z",
        },
        costPrice: null,
        platformProfit: null,
        changePercent: null,
      }],
      exchangeRates: [],
      syncedAt: "2026-09-20T00:00:00.000Z",
    },
  };
}

test("设置 EVM 偏好不会用旧来源覆盖并发刷新的最新快照", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "kanban-evm-scope-"));
  const database = new SqliteDashboardDatabase(path.join(root, "data.sqlite"));
  try {
    const at = new Date().toISOString();
    const original = evmAuthorization("test-only");
    original.snapshot.syncedAt = at;
    await database.connectEvm(original, "secret-reference", at);
    const [current] = await database.listSources();
    const latest = current.snapshot.holdings[0];
    latest.marketValue = "125";
    latest.sourceMarketValue = { amount: "125", currency: "USD" };
    current.snapshot.total.amount = "125";
    await database.updateSource(current);
    const lifecycle = new DatabaseAssetSourceLifecycle(database, {} as TransactionalSecretStore);
    await lifecycle.setEvmTokenPreference(current.id, ["evm:1:native"], "ignored");
    const [hidden] = await database.listSources();
    assert.equal(hidden.snapshot.total.amount, "0");
    assert.deepEqual(hidden.ignoredAssetKeys, ["evm:1:native"]);
    assert.equal(hidden.snapshot.holdings[0].marketValue, "125");
    assert.equal((await database.listDailyAssetTrendObservations())[0].total.USD, "0");
    await lifecycle.setEvmTokenPreference(current.id, ["evm:1:native"], "included");
    const [restored] = await database.listSources();
    assert.equal(restored.snapshot.total.amount, "125");
    assert.equal(restored.snapshot.syncedAt, at);
    assert.equal((await database.listDailyAssetTrendObservations())[0].total.USD, "125");
  } finally {
    database.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("EVM 关注范围变化不制造盈亏，重新关注等刷新后的有效报价", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "kanban-evm-scope-profit-"));
  const database = new SqliteDashboardDatabase(path.join(root, "data.sqlite"));
  try {
    const now = new Date();
    const at = now.toISOString();
    const today = shanghaiDay(now);
    const fromDay = shanghaiDay(new Date(now.getTime() - 86_400_000));
    const tokenKey = "evm:1:0x" + "a".repeat(40);
    const base = source();
    const native = base.snapshot.holdings[0]!;
    const token = {
      ...native,
      symbol: "TOK",
      name: "Token",
      sourceAsset: tokenKey,
      quantity: "1",
      currentPrice: { amount: "25", currency: "USD" },
      marketValue: "25",
      sourceMarketValue: { amount: "25", currency: "USD" },
    };
    const authorization: EvmWatchAuthorizationResult & {
      enrollment?: { bookId: "crypto"; fromDay: string };
    } = {
      ...evmAuthorization("test-only"),
      evmPreferences: { ignoredAssetKeys: [], includedAssetKeys: [tokenKey] },
      snapshot: {
        ...base.snapshot,
        total: { amount: "1025", currency: "USD" },
        holdings: [{ ...native, currentPrice: { amount: "1000", currency: "USD" }, marketValue: "1000", sourceMarketValue: { amount: "1000", currency: "USD" } }, token],
        syncedAt: at,
      },
      enrollment: { bookId: "crypto", fromDay },
    };
    await database.connectEvm(authorization, "secret-reference", at);
    await database.saveBookRecord("crypto", {
      id: "opening", day: fromDay, kind: "opening", amount: "1000", currency: "USD",
    }, at);
    const lifecycle = new DatabaseAssetSourceLifecycle(database, {} as TransactionalSecretStore);
    const sourceId = (await database.listSources())[0]!.id;
    const analyze = async () => analyzeInvestmentBook({
      state: await database.readInvestmentBooks(),
      bookId: "crypto",
      sources: await database.listSources(),
      manualRecords: [],
      automaticValues: [],
      currentDay: today,
    });

    assert.equal((await analyze()).current?.total, "1025");
    assert.equal((await analyze()).current?.profit, "25");

    await lifecycle.setEvmTokenPreference(sourceId, [tokenKey], "ignored");
    const hidden = await analyze();
    assert.equal(hidden.current?.total, "1000");
    assert.equal(hidden.current?.profit, "25");

    await lifecycle.setEvmTokenPreference(sourceId, [tokenKey], "included");
    const pending = await analyze();
    assert.equal(pending.current?.total, "1025");
    assert.equal(pending.current?.profit, null);
    assert.match(pending.missingReason ?? "", /范围变更缺少估值/);

    const lease = {
      sourceId,
      token: "evm-price-refresh",
      now: new Date(now.getTime() + 1_000).toISOString(),
      leaseMs: 60_000,
    };
    assert.equal(await database.refreshGuard!.claim(lease), true);
    const current = (await database.listSources())[0]!;
    const refreshedAt = new Date(now.getTime() + 2_000).toISOString();
    const holdings = current.snapshot.holdings.map(holding => holding.sourceAsset === tokenKey
      ? {
          ...holding,
          currentPrice: { amount: "30", currency: "USD" },
          marketValue: "30",
          sourceMarketValue: { amount: "30", currency: "USD" },
          valuation: { status: "valued" as const, priceSource: "CoinGecko", pricedAt: refreshedAt },
        }
      : holding);
    assert.equal(await database.refreshGuard!.commit({
      ...lease,
      source: {
        ...current,
        snapshot: { ...current.snapshot, total: { amount: "1030", currency: "USD" }, holdings, syncedAt: refreshedAt },
        sync: { status: "current", lastSuccessfulAt: refreshedAt, lastAttemptAt: refreshedAt, error: null },
      },
      recordObservation: true,
    }), true);
    await database.refreshGuard!.release(lease);

    const resolved = await analyze();
    assert.equal(resolved.current?.total, "1030");
    assert.equal(resolved.current?.profit, "25");
    const scopeChanges = (await database.readInvestmentBooks()).scopeChanges ?? [];
    assert.deepEqual(scopeChanges.map(({ reason, amount }) => ({ reason, amount })), [
      { reason: "unfollow", amount: "-25" },
      { reason: "follow", amount: "30" },
    ]);
  } finally {
    database.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("升级到显式 EVM 关注规则时，旧版自动计入的代币按范围退出处理", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "kanban-evm-follow-migration-"));
  const databasePath = path.join(root, "data.sqlite");
  let database: SqliteDashboardDatabase | undefined = new SqliteDashboardDatabase(databasePath);
  let migrated: SqliteDashboardDatabase | undefined;
  try {
    const now = new Date();
    const at = now.toISOString();
    const today = shanghaiDay(now);
    const fromDay = shanghaiDay(new Date(now.getTime() - 86_400_000));
    const base = source();
    const tokenKey = "evm:1:0x" + "b".repeat(40);
    const authorization: EvmWatchAuthorizationResult & {
      enrollment?: { bookId: "crypto"; fromDay: string };
    } = {
      ...evmAuthorization("test-only"),
      snapshot: {
        ...base.snapshot,
        total: { amount: "125", currency: "USD" },
        holdings: [
          ...base.snapshot.holdings,
          {
            ...base.snapshot.holdings[0]!,
            sourceAsset: tokenKey,
            symbol: "TOK",
            name: "Token",
            quantity: "1",
            currentPrice: { amount: "25", currency: "USD" },
            marketValue: "25",
            sourceMarketValue: { amount: "25", currency: "USD" },
          },
        ],
        syncedAt: at,
      },
      enrollment: { bookId: "crypto", fromDay },
    };
    await database.connectEvm(authorization, "secret-reference", at);
    await database.saveBookRecord("crypto", {
      id: "opening", day: fromDay, kind: "opening", amount: "100", currency: "USD",
    }, at);
    const before = analyzeInvestmentBook({
      state: await database.readInvestmentBooks(),
      bookId: "crypto",
      sources: await database.listSources(),
      manualRecords: [],
      automaticValues: [],
      currentDay: today,
    });
    assert.equal(before.current?.total, "100");
    assert.equal(before.current?.profit, "0");

    const sql = (database as unknown as { database: DatabaseSync }).database;
    sql.prepare("UPDATE schema_metadata SET value = '27' WHERE key = 'schema_version'").run();
    database.close();
    database = undefined;

    migrated = new SqliteDashboardDatabase(databasePath);
    const state = await migrated.readInvestmentBooks();
    assert.equal(state.scopeChanges?.length, 1);
    const [scopeChange] = state.scopeChanges ?? [];
    if (scopeChange?.reason !== "unfollow") {
      assert.fail("升级后应记录取消关注的范围变更");
    }
    assert.deepEqual({
      assetKey: scopeChange.assetKey,
      day: scopeChange.day,
      reason: scopeChange.reason,
      amount: scopeChange.amount,
    }, {
      assetKey: tokenKey,
      day: today,
      reason: "unfollow",
      amount: "-25",
    });
    const after = analyzeInvestmentBook({
      state,
      bookId: "crypto",
      sources: await migrated.listSources(),
      manualRecords: [],
      automaticValues: [],
      currentDay: today,
    });
    assert.equal(after.current?.total, "100");
    assert.equal(after.current?.profit, "25");
  } finally {
    database?.close();
    migrated?.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("断开保留凭证、卡片和历史，直接恢复沿用身份，永久删除才清理凭证", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "kanban-lifecycle-"));
  const database = new SqliteDashboardDatabase(path.join(root, "data.sqlite"));
  const archiveRoot = path.join(root, "archive");
  const values = new Map([["secret-reference", "read-only-credentials"]]);
  const lifecycle = new DatabaseAssetSourceLifecycle(database, {
    get: async (reference) => values.get(reference) ?? null,
    remove: async (reference) => { values.delete(reference); },
  } as SecretStore, (account, id) => removeArchivedDailyAssets(database, archiveRoot, account, id));
  try {
    const original = source();
    const at = original.snapshot.syncedAt;
    await database.connectLongbridge({
      credentials: "read-only-credentials",
      account: { id: "longbridge-fixture", label: "长桥账户" },
      permissions: ["account", "positions"],
      snapshot: {
        ...original.snapshot,
        exchangeRates: [
          { baseCurrency: "USD", quoteCurrency: "CNY", rate: "7.2", source: "fixture", observedAt: at },
          { baseCurrency: "USD", quoteCurrency: "HKD", rate: "7.8", source: "fixture", observedAt: at },
        ],
      },
    }, "secret-reference", at);
    const connected = (await database.listSources())[0];
    const cards = await database.listAssetCards();
    const baselines = await database.listDailyAssetSnapshots();
    const trends = await database.listDailyAssetTrendObservations();
    await database.initializeAssetFullRefresh(at);
    assert.equal(baselines.length, 1);
    assert.equal(trends.length, 1);

    await lifecycle.disconnect(connected.id);
    assert.equal(values.get("secret-reference"), "read-only-credentials");
    assert.deepEqual(await database.readAssetFullRefreshState(), {
      attemptedAt: null,
      inProgressAt: null,
    });
    assert.deepEqual((await database.listSources())[0], { ...connected, lifecycle: "disconnected" });
    assert.deepEqual(await database.listAssetCards(), cards);
    assert.deepEqual(await database.listDailyAssetSnapshots(), baselines);
    assert.deepEqual(await database.listDailyAssetTrendObservations(), trends);

    values.delete("secret-reference");
    await assert.rejects(lifecycle.restore(connected.id), /原连接凭证已不存在/);
    assert.equal((await database.listSources())[0].lifecycle, "disconnected");
    values.set("secret-reference", "read-only-credentials");
    await lifecycle.restore(connected.id);
    assert.deepEqual((await database.listSources())[0], { ...connected, lifecycle: "connected" });
    assert.deepEqual(await database.listAssetCards(), cards);
    assert.deepEqual(await database.listDailyAssetSnapshots(), baselines);
    assert.deepEqual(await database.listDailyAssetTrendObservations(), trends);

    const account = { memberId: "123", accountChannel: "fixture" };
    await database.pinLongbridgeAccount(connected.id, account);
    const day = "2026-09-19";
    await archiveDailyAsset(archiveRoot, {
      day, sourceId: connected.id, account, timeZone: "Asia/Shanghai", path: LONG_BRIDGE_DAILY_PATH,
      query: dailyAssetQuery(day), fetchedAt: at, response: { source: "fixture" },
    });
    await stat(path.join(archiveRoot, "provider-history", "longbridge", "fixture-123", `${day}.json`));

    await lifecycle.deleteData(connected.id);
    assert.equal(values.size, 0);
    assert.deepEqual(await database.listSources(), []);
    assert.deepEqual(await database.listAssetCards(), []);
    assert.deepEqual(await database.listDailyAssetSnapshots(), []);
    assert.deepEqual(await database.listDailyAssetTrendObservations(), []);
    await assert.rejects(stat(path.join(archiveRoot, "provider-history", "longbridge", "fixture-123", `${day}.json`)));
  } finally {
    database.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("断开和删除在刷新周期清理失败时保持来源事务回滚", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "kanban-refresh-cycle-rollback-"));
  const database = new SqliteDashboardDatabase(path.join(root, "data.sqlite"));
  const sql = (database as unknown as { database: DatabaseSync }).database;
  const at = "2026-09-20T00:00:00.000Z";
  const lifecycle = new DatabaseAssetSourceLifecycle(database, {
    get: async () => "read-only-credentials",
    remove: async () => undefined,
    put: async () => "unused",
    replace: async () => undefined,
  });
  try {
    await database.connectEvm(evmAuthorization("read-only-credentials"), "source-secret-reference", at);
    const connected = (await database.listSources())[0];
    await database.initializeAssetFullRefresh(at);
    sql.exec(`CREATE TRIGGER reject_refresh_cycle_clear
      BEFORE DELETE ON schema_metadata
      WHEN OLD.key = 'asset_full_refresh_attempted_at'
      BEGIN SELECT RAISE(ABORT, 'fixture refresh cycle clear failure'); END;`);

    await assert.rejects(
      lifecycle.disconnect(connected.id),
      /fixture refresh cycle clear failure/,
    );
    assert.equal((await database.listSources())[0].lifecycle, undefined);
    assert.deepEqual(await database.readAssetFullRefreshState(), {
      attemptedAt: at,
      inProgressAt: null,
    });

    sql.exec("DROP TRIGGER reject_refresh_cycle_clear");
    await lifecycle.disconnect(connected.id);
    await lifecycle.restore(connected.id);
    await database.initializeAssetFullRefresh(at);
    sql.exec(`CREATE TRIGGER reject_refresh_cycle_clear
      BEFORE DELETE ON schema_metadata
      WHEN OLD.key = 'asset_full_refresh_attempted_at'
      BEGIN SELECT RAISE(ABORT, 'fixture refresh cycle clear failure'); END;`);

    await assert.rejects(
      lifecycle.deleteData(connected.id),
      /fixture refresh cycle clear failure/,
    );
    assert.equal((await database.listSources()).length, 1);
    assert.equal((await database.listSources())[0].lifecycle, "connected");
  } finally {
    database.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("删除主数据成功但外部清理状态暂不可读时返回待清理", async () => {
  let current: AssetSourceSummary[] = [source()];
  const database = {
    listSources: async () => current,
    deleteAssetSourceData: async () => { current = []; },
    listPendingAssetSourceCleanups: async () => {
      throw new Error("fixture cleanup state unavailable");
    },
  } as unknown as DashboardDatabase;
  const secrets: SecretStore = {
    get: async () => "read-only-credentials",
    put: async () => "unused",
    replace: async () => undefined,
    remove: async () => undefined,
  };
  const lifecycle = new DatabaseAssetSourceLifecycle(database, secrets);

  const result = await lifecycle.deleteData("ethereum");

  assert.deepEqual(result, { cleanupPending: true });
  assert.deepEqual(current, []);
});

test("来源重新授权后旧凭证清理失败仍可重试", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "kanban-reconnect-cleanup-"));
  const database = new SqliteDashboardDatabase(path.join(root, "data.sqlite"));
  const values = new Map([
    ["old-secret-reference", "old-read-only-credentials"],
  ]);
  let failOldRemoval = true;
  const secrets: TransactionalSecretStore = {
    stage: async (value) => {
      values.set("new-secret-reference", value);
      return "new-secret-reference";
    },
    commit: async () => undefined,
    put: async (value) => {
      values.set("put-secret-reference", value);
      return "put-secret-reference";
    },
    get: async (reference) => values.get(reference) ?? null,
    replace: async (reference, value) => { values.set(reference, value); },
    remove: async (reference) => {
      if (reference === "old-secret-reference" && failOldRemoval) {
        failOldRemoval = false;
        throw new Error("fixture reconnect cleanup failure");
      }
      values.delete(reference);
    },
  };
  const clock: Clock = { now: () => new Date("2026-09-20T00:00:00.000Z") };
  const fullRefreshState = {} as AssetFullRefreshState;
  try {
    await database.connectEvm(evmAuthorization("old-read-only-credentials"), "old-secret-reference", "2026-09-20T00:00:00.000Z");
    const connected = (await database.listSources())[0];
    const connections = new DatabaseAssetSourceConnections(
      database,
      secrets,
      Promise.resolve(),
      clock,
      fullRefreshState,
    );

    await connections.reconnectEvm(connected.id, evmAuthorization("new-read-only-credentials"));

    assert.equal(values.has("old-secret-reference"), true);
    assert.equal((await database.listSources())[0].credentialReference, "new-secret-reference");
    assert.equal((await database.listPendingAssetSourceCleanups()).length, 1);

    const lifecycle = new DatabaseAssetSourceLifecycle(database, secrets);
    assert.equal(await lifecycle.retryPendingExternalCleanups(), true);
    assert.equal(values.has("old-secret-reference"), true);
    assert.equal((await database.listPendingAssetSourceCleanups()).length, 1);
    assert.equal(await lifecycle.retryPendingExternalCleanups(), false);
    assert.equal(values.has("old-secret-reference"), false);
    assert.deepEqual(await database.listPendingAssetSourceCleanups(), []);
  } finally {
    database.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("来源已保存时刷新周期初始化失败不让接入请求误报失败", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "kanban-source-refresh-state-"));
  const database = new SqliteDashboardDatabase(path.join(root, "data.sqlite"));
  const values = new Map<string, string>();
  const secrets: TransactionalSecretStore = {
    stage: async (value) => {
      values.set("source-secret-reference", value);
      return "source-secret-reference";
    },
    commit: async () => undefined,
    put: async (value) => {
      values.set("put-secret-reference", value);
      return "put-secret-reference";
    },
    get: async (reference) => values.get(reference) ?? null,
    replace: async (reference, value) => { values.set(reference, value); },
    remove: async (reference) => { values.delete(reference); },
  };
  const fullRefreshState = {
    initialize: async () => { throw new Error("fixture refresh state failure"); },
  } as unknown as AssetFullRefreshState;
  try {
    const connections = new DatabaseAssetSourceConnections(
      database,
      secrets,
      Promise.resolve(),
      { now: () => new Date("2026-09-20T00:00:00.000Z") },
      fullRefreshState,
    );

    await assert.doesNotReject(
      connections.connectEvm(evmAuthorization("read-only-credentials")),
    );
    const connected = (await database.listSources())[0];
    assert.equal(connected.credentialReference, "source-secret-reference");
    assert.notEqual(connected.lifecycle, "disconnected");
  } finally {
    database.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("来源重连失败且新凭证补偿删除失败时登记待清理", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "kanban-reconnect-compensation-"));
  const database = new SqliteDashboardDatabase(path.join(root, "data.sqlite"));
  const sql = (database as unknown as { database: DatabaseSync }).database;
  const values = new Map([
    ["old-secret-reference", "old-read-only-credentials"],
  ]);
  let failNewRemoval = true;
  const secrets: TransactionalSecretStore = {
    stage: async (value) => {
      values.set("new-secret-reference", value);
      return "new-secret-reference";
    },
    commit: async () => undefined,
    put: async (value) => {
      values.set("put-secret-reference", value);
      return "put-secret-reference";
    },
    get: async (reference) => values.get(reference) ?? null,
    replace: async (reference, value) => { values.set(reference, value); },
    remove: async (reference) => {
      if (reference === "new-secret-reference" && failNewRemoval) {
        failNewRemoval = false;
        throw new Error("fixture new credential cleanup failure");
      }
      values.delete(reference);
    },
  };
  const fullRefreshState = {} as AssetFullRefreshState;
  try {
    await database.connectEvm(evmAuthorization("old-read-only-credentials"), "old-secret-reference", "2026-09-20T00:00:00.000Z");
    const connected = (await database.listSources())[0];
    sql.exec(`CREATE TRIGGER reject_source_reconnect_compensation
      BEFORE UPDATE ON asset_sources
      WHEN NEW.lifecycle = 'connected'
      BEGIN SELECT RAISE(ABORT, 'fixture reconnect compensation failure'); END;`);
    const connections = new DatabaseAssetSourceConnections(
      database,
      secrets,
      Promise.resolve(),
      { now: () => new Date("2026-09-20T00:00:00.000Z") },
      fullRefreshState,
    );

    await assert.rejects(
      connections.reconnectEvm(connected.id, evmAuthorization("new-read-only-credentials")),
      /来源重连失败|凭证删除失败/,
    );

    assert.equal((await database.listSources())[0].credentialReference, "old-secret-reference");
    assert.equal(values.has("new-secret-reference"), true);
    const pending = await database.listPendingAssetSourceCleanups();
    assert.equal(pending.length, 1);
    assert.equal(pending[0].credentialReference, "new-secret-reference");

    const lifecycle = new DatabaseAssetSourceLifecycle(database, secrets);
    assert.equal(await lifecycle.retryPendingExternalCleanups(), false);
    assert.equal(values.has("new-secret-reference"), false);
    assert.deepEqual(await database.listPendingAssetSourceCleanups(), []);
  } finally {
    database.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("来源删除的外部清理失败时保留可恢复记录，并保护同账户的新归档", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "kanban-lifecycle-cleanup-"));
  const database = new SqliteDashboardDatabase(path.join(root, "data.sqlite"));
  const archiveRoot = path.join(root, "archive");
  const values = new Map([["secret-reference", "read-only-credentials"]]);
  let failSecretRemoval = true;
  let failArchiveRemoval = true;
  const secrets: SecretStore = {
    get: async (reference) => values.get(reference) ?? null,
    remove: async (reference) => {
      if (failSecretRemoval) {
        failSecretRemoval = false;
        throw new Error("fixture secret cleanup failure");
      }
      values.delete(reference);
    },
  } as SecretStore;
  const removeArchive = async (account: { memberId: string; accountChannel: string }, id: string) => {
    if (failArchiveRemoval) {
      failArchiveRemoval = false;
      throw new Error("fixture archive cleanup failure");
    }
    await removeArchivedDailyAssets(database, archiveRoot, account, id);
  };
  const lifecycle = new DatabaseAssetSourceLifecycle(database, secrets, removeArchive);
  try {
    const original = source();
    await database.connectLongbridge({
      credentials: "read-only-credentials",
      account: { id: "longbridge-fixture", label: "长桥账户" },
      permissions: ["account", "positions"],
      snapshot: original.snapshot,
    }, "secret-reference", original.snapshot.syncedAt);
    const connected = (await database.listSources())[0];
    const account = { memberId: "123", accountChannel: "fixture" };
    await database.pinLongbridgeAccount(connected.id, account);
    const day = "2026-09-19";
    await archiveDailyAsset(archiveRoot, {
      day,
      sourceId: connected.id,
      account,
      timeZone: "Asia/Shanghai",
      path: LONG_BRIDGE_DAILY_PATH,
      query: dailyAssetQuery(day),
      fetchedAt: original.snapshot.syncedAt,
      response: { source: "fixture" },
    });
    const archivedFile = path.join(
      archiveRoot,
      "provider-history",
      "longbridge",
      "fixture-123",
      `${day}.json`,
    );
    await stat(archivedFile);

    const deleted = await lifecycle.deleteData(connected.id);
    assert.deepEqual(deleted, { cleanupPending: true });
    assert.deepEqual(await database.listSources(), []);
    assert.equal(values.get("secret-reference"), "read-only-credentials");
    assert.equal((await database.listPendingAssetSourceCleanups()).length, 1);

    const restarted = new DatabaseAssetSourceLifecycle(database, secrets, removeArchive);
    assert.equal(await restarted.retryPendingExternalCleanups(), true);
    assert.equal(values.has("secret-reference"), false);
    assert.equal((await database.listPendingAssetSourceCleanups()).length, 1);
    await stat(archivedFile);

    values.set("new-secret-reference", "new-read-only-credentials");
    await database.connectLongbridge({
      credentials: "new-read-only-credentials",
      account: { id: "longbridge-fixture", label: "长桥账户" },
      permissions: ["account", "positions"],
      snapshot: original.snapshot,
    }, "new-secret-reference", original.snapshot.syncedAt);
    const replacement = (await database.listSources())[0];
    await database.pinLongbridgeAccount(replacement.id, account);

    assert.equal(await restarted.retryPendingExternalCleanups(), false);
    assert.deepEqual(await database.listPendingAssetSourceCleanups(), []);
    await stat(archivedFile);
  } finally {
    database.close();
    await rm(root, { recursive: true, force: true });
  }
});
