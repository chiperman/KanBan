import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { executeAssetSourceDelete, executeAssetSourcePatch } from "./asset-source-commands";
import { createProductionServices, SqliteDashboardDatabase } from "./production";
import { readSettingsAssets } from "./settings-data";

test("正式服务组合通过 SQLite 保存、读取和删除来源投资记录", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "kanban-service-contract-"));
  t.after(async () => {
    await rm(root, { recursive: true, force: true });
  });
  const services = createProductionServices(root);
  try {
    await services.secrets.get("missing-test-reference");
    assert.deepEqual(await services.assetSourceDetails.listSourceInvestmentHistories(), []);

    const now = "2026-01-02T12:00:00.000Z";
    await services.manualAssetRecords.create({ label: "Test source" });
    const [source] = await services.assetSources.list();
    assert.ok(source);
    const context = {
      id: source.id,
      source,
      services: {
        clock: { now: () => new Date(now) },
        assetSourceDetails: services.assetSourceDetails,
        assetSourceLifecycle: services.assetSourceLifecycle,
        manualAssetRecords: services.manualAssetRecords,
        assetSourceOnboarding: services.assetSourceOnboarding,
      },
    };
    const input = {
      action: "investment-record", id: "flow", day: "2026-01-01",
      kind: "deposit", amount: "100", currency: "USD",
    };
    assert.equal(await executeAssetSourcePatch(context, input), true);
    const records = await services.assetSourceDetails.listSourceInvestmentRecords(source.id);
    assert.equal(records.length, 1);
    assert.equal(records[0].recordedAt, now);
    const detail = await services.assetSourceDetails.readSourceDetail({ sourceId: source.id });
    assert.equal(detail.sources[0].id, source.id);
    assert.deepEqual(detail.investmentRecords, records);
    assert.equal(detail.firstDay, undefined, "只有入金时尚无资产走势起点");
    await services.manualAssetRecords.record(source.id, {
      day: "2026-01-02", amount: "105", currency: "USD",
    });
    const valued = await services.assetSourceDetails.readSourceDetail({ sourceId: source.id, from: "2026-01-03" });
    assert.equal(valued.firstDay, "2026-01-02", "首笔余额决定走势起点，不随查看区间改变");
    assert.deepEqual(valued.investmentRecords, records);
    assert.equal(await executeAssetSourceDelete(context, {
      action: "investment-record", recordId: "flow",
    }), "handled");
    assert.deepEqual(await services.assetSourceDetails.listSourceInvestmentRecords(source.id), []);
  } finally {
    (services.assetSourceDetails as unknown as { database: DatabaseSync }).database.close();
  }
});

test("数据设置每次只读一份来源、趋势和刷新状态，改名和跨日后重新计算采集状态", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "kanban-settings-"));
  const services = createProductionServices(root);
  const db = services.assetSourceDetails;
  assert.ok(db instanceof SqliteDashboardDatabase);
  t.after(async () => {
    db.close();
    await rm(root, { recursive: true, force: true });
  });
  // 等待组合根的异步凭证恢复完成，以免清理临时库时仍在创建锁文件。
  await services.secrets.get("missing-test-reference");
  const at = "2026-10-01T15:59:00.000Z";
  await db.initializeAssetFullRefresh(at);
  await db.connectLongbridge({
    credentials: "fixture", permissions: ["account", "positions"],
    account: { id: "fixture", label: "账户 A" },
    snapshot: {
      total: { amount: "100", currency: "USD" }, holdings: [],
      exchangeRates: [
        { baseCurrency: "USD", quoteCurrency: "CNY", rate: "7", source: "fixture", observedAt: at },
        { baseCurrency: "USD", quoteCurrency: "HKD", rate: "7.8", source: "fixture", observedAt: at },
      ], syncedAt: at,
    },
  }, "fixture-reference", at);
  const sources = t.mock.method(db, "listSources");
  const trend = t.mock.method(db, "listDailyAssetTrendObservations");
  const singleDay = t.mock.method(db, "readDailyAssetTrendObservation");
  const refresh = t.mock.method(db, "readAssetFullRefreshState");

  const first = await readSettingsAssets(services, new Date(at));
  assert.equal(first.collection?.sources[0].observedAt, at);
  assert.equal(first.collection?.firstCompleteAt, at);
  assert.equal(first.collection?.nextCollectionAt, "2026-10-01T16:59:00.000Z");
  assert.equal(sources.mock.callCount(), 1);
  assert.equal(trend.mock.callCount(), 1);
  assert.equal(refresh.mock.callCount(), 1);
  assert.equal(singleDay.mock.callCount(), 0);

  await services.assetSourceLifecycle.setDisplayName(first.storedSources[0].id, "新名称");
  const next = await readSettingsAssets(services, new Date("2026-10-01T16:00:00.000Z"));
  assert.equal(next.storedSources[0].displayName, "新名称");
  assert.equal(next.collection?.sources[0].label, "新名称");
  assert.equal(next.collection?.sources[0].observedAt, null);
  assert.equal(next.collection?.firstCompleteAt, null);
  assert.equal(first.collection?.sources[0].label, "账户 A");
});
