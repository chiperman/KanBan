import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";
import { SourceIsolatedAssetSynchronization } from "./refresh/asset-synchronization";
import { connectionReference } from "./asset-sources/longbridge-connection";
import { DatabaseAssetFullRefreshState, DatabaseAssetSources, DatabaseDailyAssetSnapshots } from "./persistence/adapters";
import { SqliteDashboardDatabase } from "./persistence/sqlite-database";
import type { AssetSourceSummary } from "./ports";
import { currentPortfolio } from "@/domain/current-portfolio";
import { projectTotalAssetTrendObservations, scopeAssetObservations } from "@/domain/total-asset-trend";
import { availableSnapshots, explainChange, snapshotHistory, snapshotWindowStart } from "@/domain/portfolio-snapshots";

async function fixture(t: TestContext) {
  const root = await mkdtemp(path.join(tmpdir(), "kanban-daily-trend-"));
  const database = new SqliteDashboardDatabase(path.join(root, "data.sqlite"));
  t.after(async () => {
    (database as unknown as { database: DatabaseSync }).database.close();
    await rm(root, { recursive: true, force: true });
  });
  let now = "2026-10-02T01:00:00.000Z";
  const amounts: Record<string, string> = { alpha: "100", beta: "200" };
  const failures = new Set<string>();
  const sources: AssetSourceSummary[] = ["alpha", "beta"].map(id => ({
    id, kind: id === "alpha" ? "longbridge" : "binance", label: id, accountId: id,
    permissions: [],
    credentialReference: id === "alpha" ? connectionReference({
      version: 1, mode: "cli", accountId: id, account: { memberId: "123", accountChannel: "fixture" },
    }) : "fixture-" + id,
    snapshot: { total: { amount: amounts[id], currency: "USD" }, holdings: [], syncedAt: now,
      coverage: { status: "complete", totalIsAuthoritative: true, products: [], unexplainedValue: null, excludedPositiveAccounts: [] },
      exchangeRates: id === "alpha" ? [
        { baseCurrency: "USD", quoteCurrency: "CNY", rate: "7", source: "fixture", observedAt: now },
        { baseCurrency: "USD", quoteCurrency: "HKD", rate: "7.8", source: "fixture", observedAt: now },
      ] : [],
    },
    sync: { status: "current", lastSuccessfulAt: now, lastAttemptAt: now, error: null },
  }));
  await database.replaceSources(sources);
  const snapshots = new DatabaseDailyAssetSnapshots(database);
  const synchronization = new SourceIsolatedAssetSynchronization(
    new DatabaseAssetSources(database), {
      get: async () => "fixture", put: async () => "fixture",
      replace: async () => {}, remove: async () => {},
    },
    { now: () => new Date(now) }, {
      async refresh({ source, attemptedAt }) {
        if (failures.has(source.id)) throw new Error("fixture unavailable");
        return { snapshot: { ...source.snapshot, syncedAt: attemptedAt,
          total: { amount: amounts[source.id], currency: "USD" } } };
      },
    }, 1_000, snapshots, new DatabaseAssetFullRefreshState(database),
  );
  return { database, snapshots, amounts, failures, synchronization,
    advance: (value: string) => { now = value; },
    async addManual() {
      await database.createManualAssetSource({ label: "手工" }, now);
      const manual = (await database.listSources()).find(source => source.kind === "manual")!;
      await database.recordManualAssetSource(manual.id, { day: "2026-10-02", amount: "50", currency: "USD" }, now);
      return manual.id;
    },
  };
}

test("总览补齐历史后与一次读取一致，首屏为各币种保留最近可用前值", async t => {
  const state = await fixture(t);
  for (const day of ["02", "03", "04", "05"]) {
    state.advance(`2026-10-${day}T01:00:00.000Z`);
    await state.synchronization.request({ intent: { reason: "manual-global" } });
  }
  const rows = await state.snapshots.listTrendObservations();
  rows.find(row => row.day === "2026-10-04")!.total.HKD = null;
  const since = snapshotWindowStart(rows, "2026-10-05");
  assert.equal(since, "2026-10-03");
  const recent = snapshotHistory(rows, [], since);
  const earlier = snapshotHistory(rows.filter(row => row.day < since));
  assert.deepEqual(availableSnapshots(recent, "HKD").map(row => row.day), ["2026-10-03", "2026-10-05"]);
  assert.equal(availableSnapshots(recent, "USD").at(-2)?.day, "2026-10-04");
  assert.deepEqual([...earlier.rows, ...recent.rows], snapshotHistory(rows).rows);
});

test("总览只归因能核对的账本，来源范围变化或端点不符时保留未归因", async t => {
  const state = await fixture(t);
  await state.synchronization.request({ intent: { reason: "manual-global" } });
  state.advance("2026-10-03T01:00:00.000Z");
  state.amounts.alpha = "125";
  state.amounts.beta = "210";
  await state.synchronization.request({ intent: { reason: "manual-global" } });
  const history = snapshotHistory(await state.snapshots.listTrendObservations(), [{
    book: { name: "美股", currency: "USD" },
    members: [{ sourceId: "alpha", bookId: "us-stocks", confirmed: true, fromDay: "2026-10-02", toDay: null }],
    points: [
      { day: "2026-10-02", total: "100", netInvestment: "100" },
      { day: "2026-10-03", total: "125", netInvestment: "120" },
    ],
  }]);
  const [start, end] = availableSnapshots(history, "CNY");
  const explain = () => explainChange(history, start, end, "CNY");
  assert.deepEqual(explain()?.effects, { 投资盈亏: "35", 账本净流入: "140", 汇率影响: "0" });
  assert.equal(explain()?.unknown, "70");
  history.ledgers[0].members[0].fromDay = end.day;
  assert.equal(explain()?.unknown, "245");
  history.ledgers[0].members[0].fromDay = start.day;
  history.ledgers[0].points[1].total = "124";
  assert.equal(explain()?.details.length, 0);
  assert.equal(explainChange(history, start, { ...end, groups: end.groups.slice(1) }, "CNY"), null);
});

test("SQLite 同日断开后全量观测移除旧来源，手工增量保留其余观测和当日基准", async t => {
  const state = await fixture(t);
  await state.synchronization.request({ intent: { reason: "manual-global" } });
  const manualId = await state.addManual();
  await state.database.disconnectAssetSource("beta");
  state.advance("2026-10-02T02:00:00.000Z");
  state.amounts.alpha = "110";
  await state.synchronization.request({ intent: { reason: "manual-global" } });
  let [trend] = await state.snapshots.listTrendObservations();
  assert.deepEqual(trend.sources.map(source => source.sourceId).sort(), ["alpha", manualId].sort());
  assert.equal(trend.total.USD, "160");
  assert.equal(trend.status, "complete");
  assert.equal((await state.database.listSources()).find(source => source.id === "beta")?.snapshot.total.amount, "200", "断开继续保留当前来源金额");
  const [previous] = await state.database.listManualAssetRecords();
  await state.database.recordManualAssetSource(manualId, { day: "2026-10-02", amount: "70", currency: "USD" }, "2026-10-02T03:00:00.000Z", previous);
  [trend] = await state.snapshots.listTrendObservations();
  assert.equal(trend.total.USD, "180");
  assert.equal(trend.sources.find(source => source.sourceId === "alpha")?.capturedAt, "2026-10-02T02:00:00.000Z");
  assert.equal((await state.snapshots.list())[0].total.USD, "300", "当天基准不得被断开或手工编辑改写");
});

test("SQLite 部分失败保留成功来源并更新新成功值，手工增量独立且恢复后更新", async t => {
  const state = await fixture(t);
  await state.synchronization.request({ intent: { reason: "manual-global" } });
  const manualId = await state.addManual();
  state.advance("2026-10-02T02:00:00.000Z");
  state.amounts.alpha = "110";
  state.failures.add("beta");
  assert.equal((await state.synchronization.request({ intent: { reason: "manual-global" } })).failureCount, 1);
  let [trend] = await state.snapshots.listTrendObservations();
  assert.equal(trend.total.USD, "360");
  assert.equal(trend.status, "complete");
  assert.equal(trend.sources.find(source => source.sourceId === "alpha")?.total.USD, "110");
  const [previous] = await state.database.listManualAssetRecords();
  await state.database.recordManualAssetSource(manualId, { day: "2026-10-02", amount: "70", currency: "USD" }, "2026-10-02T03:00:00.000Z", previous);
  [trend] = await state.snapshots.listTrendObservations();
  assert.equal(trend.total.USD, "380");
  assert.equal(trend.status, "complete");
  state.failures.clear();
  state.amounts.beta = "220";
  state.advance("2026-10-02T04:00:00.000Z");
  await state.synchronization.request({ intent: { reason: "manual-global" } });
  [trend] = await state.snapshots.listTrendObservations();
  assert.equal(trend.total.USD, "400");
  assert.equal(trend.status, "complete");
  assert.equal((await state.snapshots.list())[0].total.USD, "300");
});

test("停用账户的排除范围随 SQLite 观测保存，补录和恢复后总览仍按原范围读取", async t => {
  const { database, snapshots } = await fixture(t);
  await database.replaceSources([]);
  const initialDay = "2026-10-02";
  const initialAt = initialDay + "T01:00:00.000Z";
  const pausedIds: string[] = [];
  for (const bookId of ["a-shares", "us-stocks", "crypto", null] as const) {
    const label = bookId ?? "未归类";
    await database.createManualAssetSource({
      label, ...(bookId && { enrollment: { bookId, fromDay: initialDay } }),
    }, initialAt);
    const account = (await database.listSources()).find(source => source.label === label)!;
    pausedIds.push(account.id);
    await database.recordManualAssetSource(account.id, { day: initialDay, amount: "100", currency: "CNY" }, initialAt);
  }
  const initialMembers = (await database.readInvestmentBooks()).members;
  for (const id of pausedIds) await database.disconnectAssetSource(id);

  const day = "2026-10-05";
  const at = day + "T01:00:00.000Z";
  const gap = "2026-10-03";
  await database.createManualAssetSource({ label: "继续记账" }, at);
  const active = (await database.listSources()).find(source => source.label === "继续记账")!;
  await database.recordManualAssetSource(active.id, { day, amount: "20", currency: "CNY" }, at);
  await database.recordManualAssetSource(active.id, { day: gap, amount: "15", currency: "CNY" }, at);

  async function check() {
    const sources = await database.listSources();
    const observations = await snapshots.listTrendObservations();
    const manualRecords = await database.listManualAssetRecords();
    const { members } = await database.readInvestmentBooks();
    const scoped = scopeAssetObservations({ observations, sources, currentDay: day, manualRecords, members });
    const projected = projectTotalAssetTrendObservations(scoped);
    assert.deepEqual(members, initialMembers);
    assert.equal(currentPortfolio(sources, null, day, true).value("CNY").amount, "420");
    assert.equal(projected.find(row => row.day === initialDay)?.total.CNY, "400");
    for (const [date, amount] of [[gap, "15"], [day, "20"]]) {
      const saved = observations.find(row => row.day === date)!;
      assert.deepEqual(saved.sourceScope, [active.id]);
      assert.deepEqual(saved.pausedManualSourceIds, pausedIds);
      const value = projected.find(row => row.day === date)!;
      assert.deepEqual(value.sources.map(source => source.sourceId), [active.id]);
      assert.equal(value.total.CNY, amount);
    }
    assert.equal(scoped.find(row => row.observation.day === day)!.byId.get(pausedIds[0])?.total.CNY, "100",
      "收益账的余额沿用与组合观测的排除范围独立");
  }

  await check();
  for (const id of pausedIds) await database.restoreAssetSource(id, null);
  await check();

  const priorActive = (await database.listManualAssetRecords()).find(row => row.sourceId === active.id && row.day === day)!;
  await database.recordManualAssetSource(active.id, { day, amount: "21", currency: "CNY" }, at, priorActive);
  const edited = (await snapshots.readTrendObservation(day))!;
  assert.deepEqual(edited.pausedManualSourceIds, pausedIds);
  assert.deepEqual(edited.sourceScope, [active.id]);
  assert.equal(edited.total.CNY, "21");

  await database.deleteAssetSourceData(pausedIds[0]);
  assert.deepEqual((await snapshots.readTrendObservation(day))?.pausedManualSourceIds, pausedIds.slice(1));

  await database.recordManualAssetSource(pausedIds[1], { day: gap, amount: "30", currency: "CNY" }, at);
  const corrected = (await snapshots.readTrendObservation(gap))!;
  assert.deepEqual(corrected.pausedManualSourceIds, pausedIds.slice(1));
  assert.deepEqual(corrected.sourceScope, [active.id, pausedIds[1]]);
  assert.equal(corrected.total.CNY, "45");
  assert.deepEqual((await snapshots.readTrendObservation(day))?.pausedManualSourceIds, pausedIds.slice(1));

  await database.recordManualAssetSource(pausedIds[1], { day, amount: "40", currency: "CNY" }, at);
  const explicitlyRecorded = (await snapshots.readTrendObservation(day))!;
  assert.deepEqual(explicitlyRecorded.pausedManualSourceIds, pausedIds.slice(1));
  assert.deepEqual(explicitlyRecorded.sourceScope, [pausedIds[1], active.id]);
  assert.equal(explicitlyRecorded.total.CNY, "61");

  for (const [date, amount] of [[gap, "15"], [day, "21"]]) {
    const records = await database.listManualAssetRecords();
    const added = records.find(row => row.sourceId === pausedIds[1] && row.day === date)!;
    await database.deleteManualAssetSourceRecord(added.sourceId, date, added, at);
    const restored = (await snapshots.readTrendObservation(date))!;
    assert.deepEqual(restored.sourceScope, [active.id]);
    assert.equal(restored.total.CNY, amount);
    const projected = projectTotalAssetTrendObservations(scopeAssetObservations({
      observations: [restored], sources: await database.listSources(),
      manualRecords: await database.listManualAssetRecords(), members: (await database.readInvestmentBooks()).members,
    }));
    assert.equal(projected[0].total.CNY, amount);
  }
});
