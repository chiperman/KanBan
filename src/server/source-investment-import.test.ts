import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { SqliteDashboardDatabase } from "./persistence/sqlite-database";
import { CredentialFreeBusinessDataBackup } from "./backup/business-data-backup";
import { parseSourceInvestmentHistory } from "../domain/source-investment-history";

test("来源历史事务导入、身份隔离、幂等与备份恢复", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "kanban-source-import-"));
  const make = (name: string) => new SqliteDashboardDatabase(path.join(root, name + ".sqlite"));
  const database = make("original"); const restored = make("restored");
  try {
    await database.createManualAssetSource({ label: "A股" }, "2026-01-01T00:00:00Z");
    await database.createManualAssetSource({ label: "长桥" }, "2026-01-01T00:00:00Z");
    const [aShare, other] = await database.listSources();
    const beforeSources = await database.listSources();
    const history = parseSourceInvestmentHistory({
      sourceId: aShare.id, sourceLabel: "A股", provider: "external-ledger", accountId: "a-share-account", accountName: "大A账户", currency: "CNY",
      openingInvestment: {day:"2026-01-01",amount:"100"}, openingBasis:"用户确认", importedAt:"2026-01-11T12:00:00Z",
      records:[{id:"v1",day:"2026-01-01",kind:"valuation",amount:"100"},{id:"d1",day:"2026-01-06",kind:"deposit",amount:"100"},{id:"v2",day:"2026-01-11",kind:"valuation",amount:"180"}],
      reconciliation:{asOf:"2026-01-11",netInvestment:"200",total:"180",profit:"-20"},
    });
    await database.disconnectAssetSource(aShare.id);
    await assert.rejects(database.importSourceInvestmentHistory(history), /已停用.*恢复/);
    assert.deepEqual(await database.listSourceInvestmentHistories(), []);
    await database.restoreAssetSource(aShare.id, null);
    assert.deepEqual(await database.importSourceInvestmentHistory(history), {imported:true, records:3});
    assert.deepEqual(await database.importSourceInvestmentHistory(history), {imported:false, records:3});
    assert.deepEqual(await database.listSources(), [{ ...beforeSources[0], lifecycle: "connected" }, beforeSources[1]],
      "停用、恢复和导入均保留当前资产与账户资料");
    assert.deepEqual(await database.listInvestmentCashflows(), [], "不写组合资金账本");
    assert.deepEqual(await database.listDailyAssetTrendObservations(), [], "不补造组合历史");
    assert.equal((await database.readSourceDetail({sourceId:other.id})).investmentHistory, null);
    assert.deepEqual((await database.readSourceDetail({sourceId:aShare.id,from:"2026-01-10"})).investmentHistory, history, "区间筛选不能遗漏期初本金");
    await assert.rejects(database.importSourceInvestmentHistory({...history,sourceId:other.id}), /身份不匹配/);
    await assert.rejects(database.importSourceInvestmentHistory({...history,accountId:"wrong-account"}), /账户/);
    const edited = structuredClone(history); edited.records[0].amount = "90";
    await assert.rejects(database.importSourceInvestmentHistory(edited), /冲突/);
    assert.deepEqual(await database.listSourceInvestmentHistories(), [history]);

    const local = { id: "local", day: "2026-01-10", kind: "valuation" as const, amount: "170", currency: "CNY" as const };
    await assert.rejects(database.saveSourceInvestmentRecord(aShare.id, { ...local, kind: "opening" }, history.importedAt), /期初/);
    const early = { ...local, day: "2025-12-31" };
    await assert.rejects(database.saveSourceInvestmentRecord(aShare.id, { ...early, kind: "deposit" }, history.importedAt), /早于导入历史期初/);
    await database.saveSourceInvestmentRecord(aShare.id, local, history.importedAt);
    await assert.rejects(database.saveSourceInvestmentRecord(aShare.id, { ...early, kind: "withdrawal" }, history.importedAt), /早于导入历史期初/);
    assert.equal((await database.listSourceInvestmentRecords(aShare.id))[0].day, local.day);
    await database.saveSourceInvestmentRecord(aShare.id, early, history.importedAt);
    assert.equal((await database.listSourceInvestmentRecords(aShare.id))[0].day, early.day);

    const clock = { now: () => new Date("2026-01-12T00:00:00Z") };
    const backups = new CredentialFreeBusinessDataBackup(database, root, clock);
    const exported = await backups.exportBackup("history.json");
    const legacy = JSON.parse(await readFile(path.join(root, "history.json"), "utf8"));
    legacy.formatVersion = 5;
    delete legacy.payload.sourceInvestmentHistories;
    legacy.checksum.value = createHash("sha256").update(JSON.stringify({format:legacy.format,formatVersion:5,createdAt:legacy.createdAt,payload:legacy.payload})).digest("hex");
    await writeFile(path.join(root, "legacy.json"), JSON.stringify(legacy), {mode:0o600});
    const preview = await backups.previewRestore("legacy.json");
    assert.equal(preview.omittedHistory?.sourceInvestmentHistories, 1);
    assert.ok(preview.discardConfirmation);
    await assert.rejects(backups.restore("legacy.json", { checksum: preview.checksum }), /丢弃/);
    assert.deepEqual(await database.listSourceInvestmentHistories(), [history]);
    const restore = new CredentialFreeBusinessDataBackup(restored, root, clock);
    await restore.restore("history.json", exported);
    assert.deepEqual(await restored.listSourceInvestmentHistories(), [history]);
    assert.equal((await restored.listSourceInvestmentRecords(aShare.id))[0].day, early.day);
    await restored.deleteAssetSourceData(aShare.id);
    assert.deepEqual(await restored.listSourceInvestmentHistories(), [], "删除来源时级联清理独立历史");
  } finally {
    for (const db of [database,restored]) (db as unknown as {database:DatabaseSync}).database.close();
    await rm(root,{recursive:true,force:true});
  }
});

test("长桥禁止手动记账，外部导入和旧记录备份恢复保持可用", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "kanban-longbridge-import-"));
  const make = (name: string) => new SqliteDashboardDatabase(path.join(root, name + ".sqlite"));
  const database = make("original"), restored = make("restored"), fresh = make("fresh");
  try {
    await fresh.connectLongbridge({
      credentials: "test-reference", permissions: ["account", "positions"], account: { id: "lb-account", label: "长桥" },
      snapshot: { total: { amount: "1200", currency: "CNY" }, holdings: [], exchangeRates: [], syncedAt: "2026-09-29T00:00:00Z" },
    }, "test-reference", "2026-09-29T00:00:00Z");
    const [source] = await fresh.listSources();
    assert.deepEqual((await fresh.readStoredInvestmentBooks())?.members, [
      { sourceId: source.id, bookId: "us-stocks", fromDay: "2026-09-29", toDay: null, confirmed: false },
    ]);
    await database.replaceSources([source]);
    assert.equal(await database.readStoredInvestmentBooks(), undefined, "旧库已有来源，尚未初始化三本账");
    const history = parseSourceInvestmentHistory({
      sourceId: source.id, sourceLabel: source.label, provider: "external-ledger", accountId: "yz-lb", accountName: "长桥", currency: "CNY",
      openingInvestment: { day: "2024-04-20", amount: "0" }, openingBasis: "账本起点", importedAt: "2026-09-29T01:00:00Z",
      records: [
        { id: "first-deposit", day: "2024-04-20", kind: "deposit", amount: "1275" },
        { id: "value", day: "2024-04-21", kind: "valuation", amount: "1200" },
      ],
      reconciliation: { asOf: "2024-04-21", netInvestment: "1275", total: "1200", profit: "-75" },
    });
    await database.updateSource({ ...source, label: "重新授权后的名称", displayName: "我的美股" });
    await assert.rejects(database.importSourceInvestmentHistory({ ...history, sourceId: "missing" }), /身份不匹配/);
    assert.deepEqual(await database.importSourceInvestmentHistory(history), { imported: true, records: 2 });
    const renamed = { ...history, sourceLabel: "重新授权后的名称", accountName: "新账户名称" };
    assert.deepEqual(await database.importSourceInvestmentHistory(renamed), { imported: false, records: 2 });
    await assert.rejects(database.importSourceInvestmentHistory({ ...renamed, accountId: "other" }), /账户/);
    assert.deepEqual(await database.listSourceInvestmentHistories(), [history]);
    for (const kind of ["opening", "deposit", "withdrawal", "valuation"] as const) {
      await assert.rejects(database.saveSourceInvestmentRecord(source.id, {
        id: "new", day: "2026-09-28", kind, amount: "1", currency: "CNY",
      }, "2026-09-29T12:00:00Z"), /只有手工资产/);
    }
    const sql = (database as unknown as { database: DatabaseSync }).database;
    sql.prepare("INSERT INTO source_investment_records (id, source_id, day, kind, amount, currency, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run("legacy", source.id, "2026-09-28", "valuation", "1300", "CNY", "2026-09-29T12:00:00Z");
    const backup = new CredentialFreeBusinessDataBackup(database, root, { now: () => new Date("2026-09-29T12:00:00Z") });
    const exported = await backup.exportBackup("longbridge.json");
    await new CredentialFreeBusinessDataBackup(restored, root, { now: () => new Date("2026-09-29T12:00:00Z") }).restore("longbridge.json", exported);
    assert.deepEqual(await restored.listSourceInvestmentHistories(), [history]);
    assert.deepEqual(await restored.listSourceInvestmentRecords(source.id), await database.listSourceInvestmentRecords(source.id));
    await assert.rejects(restored.deleteSourceInvestmentRecord(source.id, "legacy"), /只有手工资产/);
    assert.equal((await restored.listSourceInvestmentRecords(source.id)).length, 1);
  } finally {
    for (const db of [database, restored, fresh]) db.close();
    await rm(root, { recursive: true, force: true });
  }
});
