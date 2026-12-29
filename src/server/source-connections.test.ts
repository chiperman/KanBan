import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";

import { DatabaseAssetSourceConnections, DatabaseAssetSourceLifecycle } from "@/server/source-connections";
import type { DashboardDatabase } from "@/server/persistence/contracts";
import type { AssetFullRefreshState, AssetSourceSummary, Clock, EvmWatchAuthorizationResult, SecretStore } from "@/server/ports";
import type { TransactionalSecretStore } from "@/server/credentials/secret-store";
import { DatabaseAssetSources, DatabaseDailyAssetSnapshots } from "@/server/persistence/adapters";
import { SourceIsolatedAssetSynchronization } from "@/server/refresh/asset-synchronization";
import { createTestServices } from "@/server/testing/fakes";
import { availableSourceTotal } from "@/domain/evm-token-preferences";
import { SqliteDashboardDatabase } from "@/server/persistence/sqlite-database";
import { removeArchivedDailyAssets } from "@/server/asset-sources/longbridge-daily-assets";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { indexInvestmentBook } from "@/domain/investment-periods";
import { analyzeInvestmentBook } from "@/domain/investment-books";

async function legacyArchive(root: string, day: string) {
  const folder = path.join(root, "provider-history", "longbridge", "fixture-123");
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, day + ".json"), "{}");
}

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
    latest.quantity = "0.0625";
    latest.marketValue = "125";
    latest.sourceMarketValue = { amount: "125", currency: "USD" };
    current.snapshot.total.amount = "125";
    await database.updateSource(current);
    const lifecycle = new DatabaseAssetSourceLifecycle(database, {} as TransactionalSecretStore);
    await lifecycle.setEvmTokenPreference(current.id, ["evm:1:native"], "ignored");
    const [hidden] = await database.listSources();
    assert.equal(hidden.snapshot.total.amount, "0");
    assert.deepEqual(hidden.ignoredAssetKeys, ["evm:1:native"]);
    assert.equal(hidden.snapshot.holdings[0].quantity, "0.0625");
    assert.equal(hidden.snapshot.holdings[0].marketValue, "125");
    assert.equal((await database.listDailyAssetTrendObservations())[0].total.USD, "0");
    await lifecycle.setEvmTokenPreference(current.id, ["evm:1:native"], "included");
    const [restored] = await database.listSources();
    assert.equal(restored.snapshot.syncedAt, at);
    assert.equal(restored.snapshot.holdings[0].quantity, "0.0625");
    assert.equal(restored.snapshot.holdings[0].marketValue, null);
    assert.equal(restored.snapshot.holdings[0].currentPrice, null);
    assert.equal(restored.snapshot.total.amount, "0");
    assert.equal(availableSourceTotal(restored), null);
    const [trend] = await database.listDailyAssetTrendObservations();
    assert.equal(trend.total.USD, null);
    assert.equal(trend.sources[0].complete, false);
  } finally {
    database.close();
    await rm(root, { recursive: true, force: true });
  }
});

const tokenKey = "evm:1:0x" + "a".repeat(40);

function walletSnapshot(syncedAt: string, tokenPrice: number | null, included: boolean, quantity = 1): AssetSourceSummary["snapshot"] {
  const native = source().snapshot.holdings[0]!;
  const price = tokenPrice === null ? null : { amount: String(tokenPrice), currency: "USD" };
  const value = tokenPrice === null ? null : { amount: String(quantity * tokenPrice), currency: "USD" };
  const valued = { status: "valued" as const, priceSource: "CoinGecko", pricedAt: syncedAt };
  return {
    syncedAt,
    exchangeRates: [],
    total: { amount: String(included && tokenPrice !== null ? 100 + quantity * tokenPrice : 100), currency: "USD" },
    holdings: [
      { ...native, valuation: valued },
      {
        ...native, symbol: "TOK", name: "Token", sourceAsset: tokenKey, quantity: String(quantity),
        currentPrice: price, marketValue: value?.amount ?? null, sourceMarketValue: value,
        valuation: price ? { ...valued } : { status: "unvalued", reason: "暂缺报价" },
      },
    ],
  };
}

type WalletBackend = "SQLite" | "fake";
type WalletChange = ["join" | "follow" | "unfollow" | "exit", string | null];

class WalletSynchronization extends SourceIsolatedAssetSynchronization {
  prices() { return this.executeBatch({ mode: "prices", scope: "evm", isFullBatch: false }); }
}

async function walletFixture(t: TestContext, backend: WalletBackend, price: number | null, included = true,
  setup: "default" | "later-join" | "yesterday" = "default", staleJoin = false) {
  const at = setup === "yesterday" ? "2026-10-11T00:00:00.000Z" : "2026-10-12T00:00:00.000Z";
  const today = "2026-10-12";
  const fromDay = setup === "later-join" ? today : "2026-10-11";
  const capital = setup === "later-join" ? "0" : "100";
  let openingDay = setup === "later-join" ? "2026-10-10" : fromDay;
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(at) });
  const fake = createTestServices();
  fake.clock.set(at);
  let database: SqliteDashboardDatabase | undefined;
  if (backend === "SQLite") {
    const root = await mkdtemp(path.join(tmpdir(), "kanban-evm-wallet-"));
    t.after(async () => {
      database?.close();
      await rm(root, { recursive: true, force: true });
    });
    database = new SqliteDashboardDatabase(path.join(root, "data.sqlite"));
  }
  const sources = database ? new DatabaseAssetSources(database) : fake.assetSources;
  const snapshots = database ? new DatabaseDailyAssetSnapshots(database) : fake.dailyAssetSnapshots;
  const lifecycle = database ? new DatabaseAssetSourceLifecycle(database, fake.secrets) : fake.assetSourceLifecycle;
  const books = database ?? fake.investmentBooks;
  const authorization = {
    ...evmAuthorization("test-only"),
    evmPreferences: { ignoredAssetKeys: [], includedAssetKeys: included ? [tokenKey] : [] },
    snapshot: walletSnapshot(at, price, included),
    enrollment: { bookId: "crypto" as const, fromDay },
  };
  const initial = authorization.snapshot.holdings[1].valuation;
  if (staleJoin && initial.status === "valued") initial.pricedAt = "2026-10-11T00:00:00.000Z";
  if (database) await database.connectEvm(authorization, await fake.secrets.put(authorization.credentials), at);
  else await fake.assetSourceConnections.connectEvm(authorization);
  await books.saveBookRecord("crypto", {
    id: "opening", day: openingDay, kind: "opening", amount: capital, currency: "USD",
  }, at);
  if (setup === "yesterday") {
    t.mock.timers.tick(86_400_000);
    fake.clock.set(new Date().toISOString());
  }
  const [{ id: sourceId }] = await sources.list();
  let quantity = 1;
  let quotedAt: string | undefined;
  const synchronization = new WalletSynchronization(
    sources, fake.secrets, fake.clock, {
      refresh: async ({ source, attemptedAt }) => {
        const snapshot = walletSnapshot(attemptedAt, price, source.includedAssetKeys?.includes(tokenKey) ?? false, quantity);
        const valuation = snapshot.holdings[1].valuation;
        if (quotedAt && valuation.status === "valued") valuation.pricedAt = quotedAt;
        return { snapshot };
      },
    }, undefined, snapshots, fake.assetFullRefreshState,
  );

  return {
    set: (status: "included" | "ignored") => lifecycle.setEvmTokenPreference(sourceId, [tokenKey], status),
    async opening(day: string) {
      const previous = (await books.readInvestmentBooks()).records.find(row => row.kind === "opening" && !row.voidedAt)!;
      await books.saveBookRecord("crypto", { id: previous.id + "-edit", replacesId: previous.id, previous,
        kind: "opening", day, amount: capital, currency: "USD" }, fake.clock.now().toISOString());
      openingDay = day;
    },
    async refresh(nextPrice: number | null, elapsed = 1_000, nextQuantity = 1,
      mode: "all" | "prices" | "stale" = "all") {
      quotedAt = mode === "stale" ? "2026-10-11T00:00:00.000Z" : undefined;
      quantity = nextQuantity;
      price = nextPrice;
      t.mock.timers.tick(elapsed);
      fake.clock.set(new Date().toISOString());
      const result = mode === "prices" ? await synchronization.prices()
        : await synchronization.request({ intent: { reason: "manual-source", sourceId } });
      assert.equal(result.successCount, 1);
    },
    async adjustments() {
      return (await books.readInvestmentBooks()).scopeChanges?.filter(row => row.reason !== "join").map(({ reason, amount }) => [reason, amount]);
    },
    async exit() {
      await books.confirmBookMember({
        bookId: "crypto", sourceId, fromDay, toDay: today, previous: { fromDay, toDay: null, confirmed: true },
      }, fake.clock.now().toISOString());
    },
    async check({ total, profit, changes, complete = true, bookTotal = complete ? total : null, observed = total }: {
      observed?: string;
      total: string; profit: string | null; changes: WalletChange[]; complete?: boolean; bookTotal?: string | null;
    }) {
      const [wallet] = await sources.list();
      const trend = await snapshots.readTrendObservation(today);
      const observation = trend?.sources.find(row => row.sourceId === sourceId);
      const state = await books.readInvestmentBooks();
      const analysis = analyzeInvestmentBook({
        state, bookId: "crypto", sources: [wallet], manualRecords: [], automaticValues: [], currentDay: today,
      });
      assert.deepEqual({
        quantity: wallet.snapshot.holdings.find(row => row.sourceAsset === tokenKey)?.quantity,
        sourceTotal: wallet.snapshot.total.amount,
        trendTotal: trend?.total.USD,
        observedTotal: observation?.total.USD,
        complete: observation?.complete,
        bookTotal: analysis.current?.total,
        netInvestment: analysis.current?.netInvestment,
        profit: analysis.current?.profit,
        changes: (state.scopeChanges ?? []).filter(row => row.reason !== "join" || row.day > openingDay).map(({ reason, amount }) => [reason, amount]),
      }, {
        quantity: String(quantity), sourceTotal: total, trendTotal: observed, observedTotal: observed, complete,
        bookTotal, netInvestment: capital, profit, changes,
      });
      const period = indexInvestmentBook(analysis, false).read({ start: openingDay, end: today, includeStart: true });
      assert.equal(period.net, "0");
      assert.equal(period.profit, profit);
      const effective = changes.some(([reason]) => reason === "exit")
        ? changes.filter(([reason]) => reason === "exit") : changes;
      assert.deepEqual(analysis.scopeChanges.map(({ reason, amount }) => [reason, amount]), effective);
      assert.equal(period.scope, effective.some(([, amount]) => amount === null) ? null
        : String(effective.reduce((sum, [, amount]) => sum + Number(amount), 0)));
      for (const change of state.scopeChanges ?? []) {
        if (change.reason === "join" && change.day <= openingDay) continue;
        if (change.amount !== null) assert.equal(change.pendingPrices, undefined);
        assert.equal(change.day, today);
        assert.equal(change.bookId, "crypto");
        assert.ok(change.reason !== "removed" && change.sourceId === sourceId);
        if (change.reason === "follow" || change.reason === "unfollow") assert.equal(change.assetKey, tokenKey);
      }
      if (changes.some(([, amount]) => amount === null)) {
        assert.match(analysis.missingReason ?? "", /范围变更缺少估值/);
      }
    },
  };
}

for (const backend of ["SQLite", "fake"] as const) {
  test(`EVM ${backend} 再关注未报价就退出，补价以退出时一枚同时结算两端`, async t => {
    const wallet = await walletFixture(t, backend, 25);
    await wallet.set("ignored");
    await wallet.set("included");
    await wallet.exit();
    await wallet.refresh(32, 1_000, 2);
    await wallet.check({ total: "164", bookTotal: "0", profit: "25",
      changes: [["unfollow", "-25"], ["follow", "32"], ["exit", "-125"]] });
  });

  test(`EVM ${backend} 首次纳入拒绝前日报价，按纳入时一枚而非刷新后两枚补价`, async t => {
    const wallet = await walletFixture(t, backend, 25, true, "later-join", true);
    await wallet.check({ total: "100", complete: false, profit: null, changes: [["join", null]] });
    await wallet.refresh(32, 1_000, 2);
    await wallet.check({ total: "164", profit: "32", changes: [["join", "132"]] });
  });

  test(`EVM ${backend} 期初日期往返后保留纳入时估值`, async t => {
    const wallet = await walletFixture(t, backend, 25, true, "later-join");
    await wallet.refresh(32);
    await wallet.check({ total: "132", profit: "7", changes: [["join", "125"]] });
    await wallet.opening("2026-10-12");
    await wallet.opening("2026-10-10");
    await wallet.check({ total: "132", profit: "7", changes: [["join", "125"]] });
    await wallet.set("ignored");
    await wallet.check({ total: "100", profit: "7", changes: [["join", "125"], ["unfollow", "-32"]] });
  });

  test(`EVM ${backend} 昨日一枚，今日退出后读到两枚不能反推退出数量`, async t => {
    const wallet = await walletFixture(t, backend, 25, true, "yesterday");
    await wallet.exit();
    await wallet.refresh(32, 1_000, 2);
    await wallet.check({ total: "164", bookTotal: "0", profit: null, changes: [["exit", null]] });
  });

  test(`EVM ${backend} 仅行情首价锁定再关注调整，不生成完整观测`, async t => {
    const wallet = await walletFixture(t, backend, 25);
    await wallet.set("ignored");
    await wallet.set("included");
    await wallet.refresh(32, 1_000, 1, "prices");
    const changes: WalletChange[] = [["unfollow", "-25"], ["follow", "32"]];
    await wallet.check({ total: "132", observed: "100", complete: false, profit: null, changes });
    await wallet.refresh(39);
    await wallet.check({ total: "139", profit: "32", changes });
  });

  test(`EVM ${backend} 刷新时间是今天也不能以昨日旧价作为再关注首价`, async t => {
    const wallet = await walletFixture(t, backend, 25);
    await wallet.set("ignored");
    await wallet.set("included");
    await wallet.refresh(32, 1_000, 1, "stale");
    await wallet.check({ total: "100", complete: false, profit: null, changes: [["unfollow", "-25"], ["follow", null]] });
    await wallet.refresh(39);
    await wallet.check({ total: "139", profit: "25", changes: [["unfollow", "-25"], ["follow", "39"]] });
  });

  test(`EVM ${backend} 重新关注保留数量，不复用退出旧价，首笔新价不制造盈亏`, async t => {
    const wallet = await walletFixture(t, backend, 25);
    await wallet.check({ total: "125", profit: "25", changes: [] });
    await wallet.set("ignored");
    await wallet.check({ total: "100", profit: "25", changes: [["unfollow", "-25"]] });
    await wallet.set("included");
    await wallet.check({
      total: "100", complete: false, profit: null, changes: [["unfollow", "-25"], ["follow", null]],
    });
    await wallet.refresh(null);
    await wallet.check({
      total: "100", complete: false, profit: null, changes: [["unfollow", "-25"], ["follow", null]],
    });
    await wallet.refresh(30);
    await wallet.check({ total: "130", profit: "25", changes: [["unfollow", "-25"], ["follow", "30"]] });
  });

  test(`EVM ${backend} 首次关注后一直缺价，取消时撤销待定调整`, async t => {
    const wallet = await walletFixture(t, backend, null, false);
    await wallet.set("included");
    await wallet.refresh(null);
    await wallet.check({ total: "100", complete: false, profit: null, changes: [["follow", null]] });
    await wallet.set("ignored");
    await wallet.check({ total: "100", profit: "0", changes: [] });
  });

  test(`EVM ${backend} 已在范围内的持仓缺价时取消关注，当日补价只结算移出金额`, async t => {
    const wallet = await walletFixture(t, backend, 25);
    await wallet.refresh(null);
    await wallet.set("ignored");
    await wallet.check({ total: "100", profit: null, changes: [["unfollow", null]] });
    await wallet.refresh(30);
    await wallet.check({ total: "100", profit: "30", changes: [["unfollow", "-30"]] });
  });

  test(`EVM ${backend} 缺价取消后同日重新关注，补价同时结算移出和纳入`, async t => {
    const wallet = await walletFixture(t, backend, 25);
    await wallet.refresh(null);
    await wallet.set("ignored");
    await wallet.set("included");
    await wallet.refresh(30);
    await wallet.check({ total: "130", profit: "30", changes: [["unfollow", "-30"], ["follow", "30"]] });
  });

  test(`EVM ${backend} 缺价退出来源后同日补价，账本保持空仓并恢复收益`, async t => {
    const wallet = await walletFixture(t, backend, null);
    await wallet.exit();
    await wallet.check({ total: "100", complete: false, bookTotal: "0", profit: null, changes: [["exit", null]] });
    await wallet.refresh(30);
    await wallet.check({ total: "130", bookTotal: "0", profit: "30", changes: [["exit", "-130"]] });
  });

  test(`EVM ${backend} 缺价取消后数量翻倍，原数量补移出价，新数量计入再关注`, async t => {
    const wallet = await walletFixture(t, backend, 25);
    await wallet.refresh(null);
    await wallet.set("ignored");
    await wallet.set("included");
    await wallet.refresh(30, 1_000, 2);
    await wallet.check({ total: "160", profit: "30", changes: [["unfollow", "-30"], ["follow", "60"]] });
  });

  test(`EVM ${backend} 退出后改变关注范围和数量，补价仍按退出时持仓`, async t => {
    const wallet = await walletFixture(t, backend, null);
    await wallet.exit();
    await wallet.set("ignored");
    await wallet.refresh(null);
    await wallet.check({ total: "100", bookTotal: "0", profit: null, changes: [["exit", null]] });
    await wallet.set("included");
    await wallet.refresh(30, 1_000, 2);
    await wallet.check({ total: "160", bookTotal: "0", profit: "30", changes: [["exit", "-130"]] });
  });

  test(`EVM ${backend} 重新关注等待补价时退出，退出金额抵消同日切换且只结算一次`, async t => {
    const wallet = await walletFixture(t, backend, 25);
    await wallet.set("ignored");
    await wallet.set("included");
    await wallet.exit();
    await wallet.refresh(30);
    const changes: WalletChange[] = [["unfollow", "-25"], ["follow", "30"], ["exit", "-125"]];
    await wallet.check({ total: "130", bookTotal: "0", profit: "25", changes });
    await wallet.refresh(40);
    await wallet.check({ total: "140", bookTotal: "0", profit: "25", changes });
  });

  test(`EVM ${backend} 退出时缺价，次日不得沿用退出前旧观测或次日新价`, async t => {
    const wallet = await walletFixture(t, backend, 25);
    await wallet.refresh(null);
    await wallet.exit();
    assert.deepEqual(await wallet.adjustments(), [["exit", null]]);
    await wallet.refresh(40, 86_400_000);
    assert.deepEqual(await wallet.adjustments(), [["exit", null]]);
  });

  test(`EVM ${backend} 缺价取消后不使用次日行情补移出金额`, async t => {
    const wallet = await walletFixture(t, backend, 25);
    await wallet.refresh(null);
    await wallet.set("ignored");
    await wallet.refresh(40, 86_400_000);
    assert.deepEqual(await wallet.adjustments(), [["unfollow", null]]);
  });

  test(`EVM ${backend} 多次切换只撤销未定价的关注，已结算的边界不随新价改写`, async t => {
    const wallet = await walletFixture(t, backend, 25);
    await wallet.set("ignored");
    await wallet.set("included");
    await wallet.set("ignored");
    await wallet.check({ total: "100", profit: "25", changes: [["unfollow", "-25"]] });
    await wallet.set("included");
    await wallet.refresh(30);
    await wallet.set("ignored");
    await wallet.set("included");
    await wallet.refresh(40);
    await wallet.refresh(42);
    await wallet.check({
      total: "142", profit: "27",
      changes: [["unfollow", "-25"], ["follow", "30"], ["unfollow", "-30"], ["follow", "40"]],
    });
  });
}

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
    const valuation = base.snapshot.holdings[0].valuation;
    if (valuation.status === "valued") valuation.pricedAt = at;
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
    const migratedChanges = state.scopeChanges?.filter(row => row.reason !== "join") ?? [];
    assert.equal(migratedChanges.length, 1);
    const [scopeChange] = migratedChanges;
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
    await legacyArchive(archiveRoot, day);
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
    await legacyArchive(archiveRoot, day);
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
