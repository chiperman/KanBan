import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { SqliteDashboardDatabase } from "./sqlite-database";
import { CredentialFreeBusinessDataBackup } from "../backup/business-data-backup";
import type { SourceInvestmentHistory } from "@/domain/source-investment-history";

const at = "2026-10-18T08:00:00.000Z";
const history: SourceInvestmentHistory = {
  sourceId: "external-a", sourceLabel: "A股", provider: "external-ledger", accountId: "a", accountName: "A股", currency: "CNY",
  openingInvestment: { day: "2026-10-01", amount: "0" }, openingBasis: "零起点", importedAt: at,
  records: [
    { id: "deposit", kind: "deposit", day: "2026-10-01", amount: "100" },
    { id: "value", kind: "valuation", day: "2026-10-11", amount: "110" },
  ], reconciliation: { asOf: "2026-10-11", total: "110", netInvestment: "100", profit: "10" },
};

test("三本账事务记账、重复导入、更正作废审计、失败回滚及备份恢复", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "kanban-books-"));
  const db = new SqliteDashboardDatabase(path.join(root, "data.sqlite"));
  const restored = new SqliteDashboardDatabase(path.join(root, "restore.sqlite"));
  const backup = new CredentialFreeBusinessDataBackup(db, root, { now: () => new Date(at) });
  try {
    await backup.exportBackup("before.json");
    assert.equal(await db.readStoredInvestmentBooks(), undefined, "备份本身不触发迁移");
    await db.readInvestmentBooks();
    for (const [bookId, currency] of [["us-stocks", "USD"], ["a-shares", "CNY"], ["crypto", "USD"]] as const) {
      const row = { id: bookId, day: "2026-10-12", kind: "deposit", amount: "20", currency };
      await db.saveBookRecord(bookId, row, at);
      await db.saveBookRecord(bookId, row, at);
      await db.saveBookRecord(bookId, { ...row, id: `${bookId}-out`, kind: "withdrawal", amount: "5" }, at);
    }
    const beforeImport = await db.readInvestmentBooks();
    assert.equal(beforeImport.records.length, 6);
    await db.importBookHistory("a-shares", history, at);
    await db.importBookHistory("a-shares", history, at);
    const imported = await db.readInvestmentBooks();
    assert.equal(imported.records.length, 9);
    assert.equal(imported.imports.length, 1);
    assert.deepEqual(await db.listInvestmentCashflows(), [], "不再写一份全局资金");
    await assert.rejects(db.saveBookRecord("crypto", { id: "wrong", day: "2026-10-12", kind: "deposit", amount: "1", currency: "CNY" }, at), /USD/);
    await assert.rejects(db.importBookHistory("us-stocks", history, at), /币种/);
    const modified = structuredClone(history);
    modified.records[0].amount = "101";
    modified.reconciliation.netInvestment = "101";
    modified.reconciliation.profit = "9";
    await assert.rejects(db.importBookHistory("a-shares", modified, at), /改写/);
    assert.deepEqual(await db.readInvestmentBooks(), imported);
    const old = imported.records.find(row => row.kind === "valuation")!;
    await db.saveBookRecord("a-shares", { id: "correction", replacesId: old.id, previous: old, day: old.day, kind: old.kind, amount: "112", currency: "CNY" }, at);
    const withdrawal = imported.records.find(row => row.id === "a-shares-out")!;
    await db.voidBookRecord("a-shares", withdrawal.id, withdrawal, at);
    const corrected = await db.readInvestmentBooks();
    assert.equal(corrected.records.find(row => row.id === old.id)?.amount, "110");
    assert.ok(corrected.records.find(row => row.id === old.id)?.voidedAt);
    assert.equal(corrected.records.find(row => row.id === "correction")?.amount, "112");
    await db.importBookHistory("a-shares", history, at);
    assert.deepEqual(await db.readInvestmentBooks(), corrected, "再次导入不会复活更正前原件");
    const deposit = imported.records.find(row => row.id === "a-shares")!;
    await assert.rejects(db.saveBookRecord("a-shares", { id: "invalid", replacesId: deposit.id, previous: deposit, day: "2026-10-12", kind: "opening", amount: "1", currency: "CNY" }, at), /类型/);
    assert.deepEqual(await db.readInvestmentBooks(), corrected, "失败操作整体回滚");
    const exported = await backup.exportBackup("after.json");
    await new CredentialFreeBusinessDataBackup(restored, root, { now: () => new Date(at) }).restore("after.json", exported);
    assert.deepEqual(await restored.readStoredInvestmentBooks(), corrected);
    const preview = await backup.previewRestore("before.json");
    assert.ok(preview.omittedHistory?.investmentBookRecords);
    await assert.rejects(backup.restore("before.json", { checksum: preview.checksum }), /明确确认/);
    await db.saveBookRecord("crypto", { id: "later", day: "2026-10-18", kind: "deposit", amount: "1", currency: "USD" }, at);
    await assert.rejects(backup.restore("before.json", preview), /明确确认/);
    const document = JSON.parse(await readFile(path.join(root, "after.json"), "utf8"));
    document.payload.investmentBooks.records.find((row: { id: string }) => row.id === old.id).amount = "999";
    const { format, formatVersion, createdAt, payload } = document;
    document.checksum.value = createHash("sha256").update(JSON.stringify({ format, formatVersion, createdAt, payload })).digest("hex");
    await writeFile(path.join(root, "tampered.json"), JSON.stringify(document), { mode: 0o600 });
    await assert.rejects(backup.previewRestore("tampered.json"), /原件与账本/);
    await assert.rejects(restored.replaceBusinessData({ ...payload }), /原件与账本/);
    assert.deepEqual(await restored.readStoredInvestmentBooks(), corrected, "直接恢复失败不破坏原数据");
  } finally {
    db.close(); restored.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("永久删除来源同步清理账本中的来源引用与导入原件", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "kanban-books-source-delete-"));
  const db = new SqliteDashboardDatabase(path.join(root, "data.sqlite"));
  try {
    await db.createManualAssetSource({ label: "A股" }, at);
    const [source] = await db.listSources();
    await db.saveSourceInvestmentRecord(source.id, {
      id: "legacy-manual-record", day: "2026-10-12", kind: "deposit", amount: "50", currency: "CNY",
    }, at);
    await db.importSourceInvestmentHistory({
      ...history,
      sourceId: source.id,
      sourceLabel: "A股",
    });
    await db.createInvestmentCashflow({
      id: "legacy-cashflow", kind: "external-deposit", occurredAt: "2026-10-01T00:00:00.000Z",
      amount: "100", currency: "CNY", note: "外部账户 a",
      amounts: { USD: null, CNY: "100", HKD: null }, exchangeRates: [], createdAt: at, updatedAt: at,
    });
    await db.setAssetSourceManualClass(source.id, "securities");
    await db.readInvestmentBooks();
    const importedState = await db.readInvestmentBooks();
    assert.deepEqual(importedState.members, [
      { sourceId: source.id, bookId: "a-shares", fromDay: null, toDay: null, confirmed: true },
    ], "已有历史的旧来源保留原账本范围");
    const importedValuation = importedState.records.find(record => record.origin === "import" && record.kind === "valuation");
    assert.ok(importedValuation);
    await db.saveBookRecord("a-shares", {
      id: "source-correction", replacesId: importedValuation.id, previous: importedValuation, day: importedValuation.day,
      kind: "valuation", amount: "111", currency: "CNY",
    }, at);

    const before = await db.readInvestmentBooks();
    assert.equal(before.members.some(member => member.sourceId === source.id), true);
    assert.equal(before.imports.length, 1);
    assert.equal(before.records.some(record => record.originKey === "source-record:legacy-manual-record"), true);
    assert.equal(before.legacyLinks.some(link => link.cashflowId === "legacy-cashflow"), true);

    await db.deleteAssetSourceData(source.id);

    const stored = await db.readStoredInvestmentBooks();
    assert.ok(stored);
    assert.equal(stored.members.some(member => member.sourceId === source.id), false);
    assert.equal(stored.imports.length, 0);
    assert.equal(stored.records.some(record => record.originKey === "source-record:legacy-manual-record"), false);
    assert.equal(stored.records.some(record => record.id === "source-correction"), false);
    assert.equal(stored.legacyLinks.some(link => link.cashflowId === "legacy-cashflow"), false);
    assert.equal(stored.unassignedLegacyIds.includes("legacy-cashflow"), true);
    assert.deepEqual(await db.listSourceInvestmentRecords(), []);
    assert.deepEqual(await db.listSourceInvestmentHistories(), []);
  } finally {
    db.close();
    await rm(root, { recursive: true, force: true });
  }
});
