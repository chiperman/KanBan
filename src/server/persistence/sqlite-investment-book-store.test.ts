import assert from "node:assert/strict";
import type { DatabaseSync } from "node:sqlite";
import type { InvestmentBookLedger } from "../investment-books";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { indexInvestmentBook } from "@/domain/investment-periods";
import { analyzeInvestmentBook, createInvestmentBookIntervalAnalyzer, type InvestmentBookState } from "@/domain/investment-books";
import { createTestServices } from "../testing/fakes";
import { DatabaseAssetSources, DatabaseDailyAssetSnapshots, DatabaseManualAssetRecords } from "./adapters";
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
    const legacyFunding = [
      { kind: "deposit", day: "2026-10-01", amount: "100", currency: "CNY" },
      { kind: "deposit", day: "2026-10-12", amount: "50", currency: "CNY" },
    ];
    const query = { sourceId: source.id };
    assert.deepEqual((await db.readSourceHistory(query))?.funding, legacyFunding);
    assert.equal(await db.readStoredInvestmentBooks(), undefined, "读取资金走势不触发迁移");
    await db.setAssetSourceManualClass(source.id, "securities");
    const importedState = await db.readInvestmentBooks();
    assert.deepEqual((await db.readSourceHistory(query))?.funding, legacyFunding, "原件、迁移记录和关联旧流水不重复");
    assert.deepEqual((await db.readSourceDetail(query)).funding, legacyFunding, "两处余额走势读取同一投影");
    assert.equal(await db.readSourceHistory({ sourceId: "other" }), null);
    const originalDeposit = importedState.records.find(row => row.origin === "import" && row.kind === "deposit")!;
    await db.saveBookRecord("a-shares", {
      id: "deposit-correction", replacesId: originalDeposit.id, previous: originalDeposit,
      day: "2026-10-03", kind: "deposit", amount: "103", currency: "CNY",
    }, at);
    await db.saveBookRecord("a-shares", {
      id: "book-only", day: "2026-10-03", kind: "withdrawal", amount: "12", currency: "CNY",
    }, at);
    assert.deepEqual((await db.readSourceHistory(query))?.funding, [
      { kind: "deposit", day: "2026-10-03", amount: "103", currency: "CNY" }, legacyFunding[1],
    ], "更正替代原日期，只能沿明确的原件关系进入来源走势");
    const correction = (await db.readStoredInvestmentBooks())!.records.find(row => row.id === "deposit-correction")!;
    await db.voidBookRecord("a-shares", correction.id, correction, at);
    assert.deepEqual((await db.readSourceHistory(query))?.funding, [legacyFunding[1]], "作废后不复活原件");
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

const today = "2026-10-18";
const bookId = "a-shares";
const currency = "CNY";
const opening = (day: string, amount: string) => ({ id: "opening", day, kind: "opening", amount, currency });

async function checkStoredPreview(db: SqliteDashboardDatabase, stored?: InvestmentBookState) {
  const { database, stores } = db as unknown as { database: DatabaseSync; stores: { investmentBooks: InvestmentBookLedger } };
  if (stored) database.prepare("UPDATE investment_book_state SET payload_json = ? WHERE id = 1").run(JSON.stringify(stored));
  const before = stored ?? await db.readStoredInvestmentBooks();
  const writes = () => database.prepare("SELECT total_changes() AS n").get()!.n;
  const count = writes();
  const preview = stores.investmentBooks.preview();
  assert.equal(writes(), count);
  assert.deepEqual(await db.readStoredInvestmentBooks(), before);
  return { preview, writes };
}

for (const adapter of ["SQLite", "fake"]) {
  async function fixture(t: test.TestContext) {
    const fake = createTestServices();
    fake.clock.set(at);
    const root = adapter === "SQLite" ? await mkdtemp(path.join(tmpdir(), "kanban-manual-scope-")) : null;
    const db = root ? new SqliteDashboardDatabase(path.join(root, "test.sqlite")) : null;
    t.after(async () => {
      db?.close();
      if (root) await rm(root, { recursive: true, force: true });
    });
    const books = db ?? fake.investmentBooks;
    const manual = db ? new DatabaseManualAssetRecords(db, fake.clock) : fake.manualAssetRecords;
    const sources = db ? new DatabaseAssetSources(db) : fake.assetSources;
    const snapshots = db ? new DatabaseDailyAssetSnapshots(db) : fake.dailyAssetSnapshots;
    async function add(fromDay: string) {
      await manual.create({ label: "证券", manualAssetClass: "securities", enrollment: { bookId, fromDay } });
      return (await sources.list()).at(-1)!.id;
    }
    async function check(total: string, capital: string, profit: string | null, amounts: (string | null)[]) {
      const state = await books.readInvestmentBooks();
      const result = analyzeInvestmentBook({ state, bookId, currentDay: today, sources: await sources.list(),
        manualRecords: await manual.list(), automaticValues: [] });
      assert.deepEqual({
        total: result.current?.total, capital: result.current?.netInvestment, profit: result.current?.profit,
        amounts: result.scopeChanges.map(row => row.amount),
      }, { total, capital, profit, amounts });
      const period = indexInvestmentBook(result, false).read({
        start: result.opening!.day, end: today, includeStart: true,
      });
      assert.equal(period.profit, profit);
      assert.equal(period.scope, amounts.includes(null) ? null : String(amounts.reduce<number>((sum, n) => sum + Number(n), 0)));
      assert.equal(period.net, String(Number(capital) - Number(result.opening!.amount)));
      return result.current;
    }
    async function reopen() {
      if (!root) return books.readStoredInvestmentBooks();
      const reopened = new SqliteDashboardDatabase(path.join(root, "test.sqlite"));
      try { return await reopened.readStoredInvestmentBooks(); }
      finally { reopened.close(); }
    }
    return { db, books, manual, sources, snapshots, add, check, reopen };
  }

  test(`${adapter} 前日同额不替代纳入日原件，删除重录后须重新确认同笔入金`, async t => {
    const { books, manual, add, check, reopen } = await fixture(t);
    const start = "2026-10-10", day = "2026-10-11";
    await books.saveBookRecord(bookId, opening(start, "0"), at);
    const id = await add(day);
    const entry = { day, amount: "137", currency } as const;
    await manual.record(id, { ...entry, day: start });
    await manual.record(id, entry);
    await manual.record(id, { ...entry, day: today, amount: "183" });
    const deposit = { ...entry, kind: "deposit", id: "in", joinSourceId: id };
    await books.saveBookRecord(bookId, deposit, at);
    await check("183", "137", "46", ["0"]);
    await manual.delete(id, day, (await manual.list()).find(row => row.day === day));
    await check("183", "137", null, [null]);
    const previous = (await reopen())!.records.find(row => row.id === "in")!;
    assert.equal(previous.joinNeedsReview, true);
    const confirm = { ...deposit, id: "confirm", replacesId: previous.id, previous };
    await assert.rejects(books.saveBookRecord(bookId, confirm, at), /关联来源/);
    await manual.record(id, entry);
    await check("183", "137", null, [null]);
    assert.deepEqual((await reopen())!.records.find(row => row.id === "in"), previous);
    await books.saveBookRecord(bookId, confirm, at);
    await check("183", "137", "46", ["0"]);
  });

  for (const linked of [true, false]) {
    test(`${adapter} 纳入改额、删除重录后${linked ? "旧关联不能复活" : "独立入金保持独立"}`, async t => {
      const { books, manual, add, check, reopen, snapshots } = await fixture(t);
      const day = "2026-10-11";
      await books.saveBookRecord(bookId, opening("2026-10-10", "0"), at);
      const id = await add(day);
      const entry = { day, amount: "137", currency } as const;
      const current = async () => (await manual.list()).find(row => row.day === day)!;
      await manual.record(id, entry);
      const deposit = { ...entry, kind: "deposit", id: "in", joinSourceId: linked ? id : null };
      await books.saveBookRecord(bookId, deposit, at);
      await manual.record(id, { ...entry, day: today, amount: "183" });
      await check("183", "137", linked ? "46" : "-91", [linked ? "0" : "137"]);
      const prior = (await books.readInvestmentBooks()).records.find(row => row.id === "in")!;
      await manual.record(id, { ...entry, amount: "148" }, await current());
      await check("183", "137", linked ? null : "-102", [linked ? null : "148"]);
      await manual.delete(id, day, await current());
      await check("183", "137", null, [null]);
      await manual.record(id, entry);
      assert.equal((await snapshots.readTrendObservation(day))?.total.CNY, "137");
      assert.equal((await snapshots.readTrendObservation(today))?.total.CNY, "183");
      await check("183", "137", linked ? null : "-91", [linked ? null : "137"]);
      const previous = (await reopen())!.records.find(row => row.id === "in")!;
      if (!linked) return assert.deepEqual(previous, prior);
      const confirm = { ...deposit, replacesId: "in", id: "confirmed", previous };
      await assert.rejects(books.saveBookRecord(bookId, { ...confirm, previous: prior }, at), /变化/);
      await books.saveBookRecord(bookId, confirm, at);
      await books.saveBookRecord(bookId, confirm, at);
      await check("183", "137", "46", ["0"]);
      assert.equal((await reopen())!.records.find(row => row.id === "confirmed")?.joinSourceId, id);
      await manual.delete(id, day, await current());
      await manual.record(id, entry);
      await check("183", "137", null, [null]);
    });
  }

  for (const [scenario, actionDay, valuationDay, exit, profit, cross] of [
    ["实时", "2026-10-15", "2026-10-15", "-199", "62", "41"],
    ["回溯", "2026-10-16", "2026-10-14", "-158", "21", "0"],
    ["旧账缺证据", "2026-10-15", null, null, null, null],
  ] as const) {
    test(`${adapter} ${scenario}退出后补期初，反复更正纳入日保留退出证据，改退出日才重算`, async t => {
      const { db, books, manual, sources, add, check, reopen } = await fixture(t);
      const start = "2026-10-10", day = "2026-10-11", next = "2026-10-12";
      const last = "2026-10-14", toDay = "2026-10-15";
      const a = await add(start);
      await manual.record(a, { day: start, amount: "100", currency });
      const b = await add(day);
      for (const entry of [day, next]) await manual.record(b, { day: entry, amount: "137", currency });
      await manual.record(b, { day: last, amount: "158", currency });
      await manual.record(b, { day: toDay, amount: "199", currency });
      async function edit(fromDay: string, end: string | null, when = at) {
        const previous = (await books.readInvestmentBooks()).members.find(row => row.sourceId === b)!;
        await books.confirmBookMember({ ...previous, previous, fromDay, toDay: end }, when);
      }
      await manual.record(a, { day: toDay, amount: "100", currency });
      await edit(day, toDay, `${actionDay}T06:00:00.000Z`);
      await books.saveBookRecord(bookId, opening(start, "100"), "2026-10-17T06:00:00.000Z");
      await manual.record(a, { day: today, amount: "100", currency });
      if (scenario === "旧账缺证据") {
        const old = { ...await books.readInvestmentBooks(), scopeChanges: [] };
        if (db) await checkStoredPreview(db, old);
        else Object.assign(books, { state: old });
      }
      for (const fromDay of [day, next, day, toDay, day]) {
        await edit(fromDay, toDay);
        const preview = db ? (await checkStoredPreview(db)).preview : await books.readStoredInvestmentBooks();
        const state = (await reopen())!;
        assert.deepEqual(state, preview);
        assert.deepEqual(await books.readInvestmentBooks(), state);
        assert.deepEqual(state.scopeChanges?.filter(row => row.reason === "exit"),
          [{ reason: "exit", bookId, sourceId: b, day: toDay, valuationDay, amount: exit }]);
        if (fromDay === toDay) {
          await check("100", "100", "0", []);
          continue;
        }
        const ledger = analyzeInvestmentBook({ state, bookId, currentDay: today, sources: await sources.list(),
          manualRecords: await manual.list(), automaticValues: [] });
        const periods = indexInvestmentBook(ledger, false);
        assert.equal(ledger.scopeChanges.find(row => row.reason === "join")?.day, fromDay);
        const full = periods.read({ start, end: today, includeStart: true });
        assert.deepEqual([ledger.current?.total, ledger.current?.netInvestment, ledger.current?.profit,
          full.profit, full.scope], ["100", "100", profit, profit, profit && "-" + profit]);
        for (const [first, end, expected] of [
          [start, today, profit], [start, last, "21"], [last, today, cross], [toDay, today, "0"],
        ] as const) {
          const interval = createInvestmentBookIntervalAnalyzer({ state, bookId, startDay: first, points: ledger.points })(end);
          assert.equal(interval.profit, expected);
          assert.equal(periods.read({ start: first, end, includeStart: false }).profit, expected);
        }
      }
      await edit(day, last);
      await check("100", "100", "0", ["137", "-137"]);
      await edit(day, null);
      await check("299", "100", "62", ["137"]);
      await edit(day, toDay);
      await check("100", "100", "21", ["137", "-158"]);
      assert.equal((await reopen())!.scopeChanges?.find(row => row.reason === "exit")?.valuationDay, last);
    });
  }

  if (adapter === "SQLite") {
    for (const scenario of [
      "更正纳入", "删除纳入", "缺纳入和实时退出", "缺纳入和回溯退出",
      "缺退出前日原件", "缺纳入原件", "缺退出证据却已推断前日",
    ]) {
      test(`SQLite 旧账${scenario}，预览、首次读取与重启按同一份手工证据核对两端`, async t => {
        const { db, books, manual, add, sources, reopen } = await fixture(t);
        const start = "2026-10-10", day = "2026-10-11", toDay = "2026-10-15";
        const pair = scenario.startsWith("缺");
        const capital = pair ? "100" : "0";
        if (pair) {
          const a = await add(start);
          await manual.record(a, { day: start, amount: "100", currency });
          await manual.record(a, { day: today, amount: "100", currency });
        }
        const b = await add(day);
        if (scenario !== "缺纳入原件") {
          await manual.record(b, { day, amount: scenario === "更正纳入" ? "148" : "137", currency });
        }
        if (pair) {
          if (scenario !== "缺退出前日原件") await manual.record(b, { day: "2026-10-14", amount: "158", currency });
          await manual.record(b, { day: toDay, amount: "199", currency });
          const previous = (await books.readInvestmentBooks()).members.find(row => row.sourceId === b)!;
          const actionDay = scenario === "缺纳入和实时退出" ? toDay : "2026-10-16";
          await books.confirmBookMember({ ...previous, previous, toDay }, `${actionDay}T06:00:00.000Z`);
        } else {
          await manual.record(b, { day: today, amount: "183", currency });
          if (scenario === "删除纳入") await manual.delete(b, day, (await manual.list()).find(row => row.day === day));
        }
        await books.saveBookRecord(bookId, opening(start, capital), "2026-10-17T06:00:00.000Z");
        const old = await books.readInvestmentBooks();
        old.scopeChanges = pair ? [] : [{ reason: "join", day, bookId, sourceId: b, amount: "137" }];
        if (scenario === "缺退出证据却已推断前日") {
          old.scopeChanges.push({ reason: "join", day, bookId, sourceId: b, amount: "137" },
            { reason: "exit", day: toDay, bookId, sourceId: b, amount: "-158",
              valuationDay: "2026-10-14", requiresExactBalance: true });
        }
        const { preview, writes } = await checkStoredPreview(db!, old);
        const read = await books.readInvestmentBooks();
        const stable = writes();
        const repeated = await books.readInvestmentBooks();
        assert.equal(writes(), stable);
        for (const state of [preview, read, repeated, (await reopen())!]) {
          assert.deepEqual(state, preview);
          const ledger = analyzeInvestmentBook({ state, bookId, currentDay: today, sources: await sources.list(),
            manualRecords: await manual.list(), automaticValues: [] });
          const period = indexInvestmentBook(ledger, false).read({ start, end: today, includeStart: true });
          const total = pair ? "100" : "183";
          const interval = createInvestmentBookIntervalAnalyzer({ state, bookId, startDay: start,
            points: [{ day: start, total: capital }, { day: today, total }] })(today);
          const profit = scenario === "更正纳入" ? "35" : null;
          const scope = profit === "35" ? "148" : null;
          assert.deepEqual([ledger.current?.total, ledger.current?.netInvestment, ledger.current?.profit,
            period.scope, period.profit, interval.profit], [total, capital, profit, scope, profit, profit]);
          assert.equal(ledger.scopeChanges.length, pair ? 2 : 1);
          if (pair) {
            const exit = state.scopeChanges?.find(row => row.reason === "exit");
            assert.deepEqual(exit, { reason: "exit", sourceId: b, bookId, day: toDay, valuationDay: null, amount: null });
            assert.equal(ledger.scopeChanges[0].amount, scenario === "缺纳入原件" ? null : "137");
          }
        }
      });
    }

    for (const evidence of ["前日", "当日", "两日同额", "无匹配"]) {
      test(`SQLite 旧账先更正余额再读账本，原退出金额匹配${evidence}`, async t => {
        const { db, books, manual, add, check, reopen } = await fixture(t);
        const fromDay = "2026-10-10", last = "2026-10-14", toDay = "2026-10-15";
        await books.saveBookRecord(bookId, opening(fromDay, "137"), at);
        const id = await add(fromDay);
        for (const [day, amount] of [[fromDay, "137"], [last, "158"], [toDay, evidence === "两日同额" ? "158" : "199"]]) {
          await manual.record(id, { day, amount, currency });
        }
        const [previous] = (await books.readInvestmentBooks()).members;
        await books.confirmBookMember({ ...previous, previous, toDay }, at);
        const old = await books.readInvestmentBooks();
        const exit = old.scopeChanges!.find(row => row.reason === "exit")!;
        delete exit.valuationDay;
        if (evidence === "当日") exit.amount = "-199";
        if (evidence === "无匹配") exit.amount = "-189";
        const { database } = db as unknown as { database: DatabaseSync };
        database.prepare("UPDATE investment_book_state SET payload_json = ? WHERE id = 1").run(JSON.stringify(old));
        await manual.record(id, { day: last, amount: "161", currency }, (await manual.list()).find(row => row.day === last));
        const saved = (await reopen())!.scopeChanges!.find(row => row.reason === "exit")!;
        assert.equal(saved.valuationDay, evidence === "前日" ? last : evidence === "当日" ? toDay : null);
        if (evidence === "前日") await check("0", "137", "24", ["-161"]);
        else if (evidence === "当日") await check("0", "137", "62", ["-199"]);
        else await check("0", "137", null, [null]);
      });
    }

    for (const historicalExit of [true, false]) {
      test(`SQLite 旧账${historicalExit ? "缺退出估值日" : "先纳入再补期初缺加入调整"}，预览只读，重开后按原边界重算`, async t => {
        const { db, books, manual, add, check, reopen } = await fixture(t);
        const start = "2026-10-10", day = historicalExit ? start : "2026-10-11";
        const capital = historicalExit ? "137" : "0";
        const id = await add(day);
        const change = async (day: string, amount: string) => manual.record(id, { day, amount, currency },
          (await manual.list()).find(row => row.day === day));
        await change(day, "137");
        await books.saveBookRecord(bookId, opening(start, capital), at);
        if (historicalExit) {
          await change("2026-10-14", "158");
          await change("2026-10-15", "199");
          const [previous] = (await books.readInvestmentBooks()).members;
          await books.confirmBookMember({ ...previous, previous, toDay: "2026-10-15" }, at);
        } else await change(today, "183");
        // b1c901a2 的真实旧库中，退出只存金额，先纳入后设期初时范围记录为空。
        const old = await books.readInvestmentBooks();
        if (!historicalExit) old.scopeChanges = [];
        for (const row of old.scopeChanges ?? []) if (row.reason === "exit") delete row.valuationDay;
        const { preview, writes } = await checkStoredPreview(db!, old);
        const total = historicalExit ? "0" : "183";
        await check(total, capital, historicalExit ? "21" : "46", [historicalExit ? "-158" : "137"]);
        assert.deepEqual(await reopen(), preview);
        const stable = writes();
        assert.deepEqual(await books.readInvestmentBooks(), preview);
        assert.equal(writes(), stable);
        if (historicalExit) {
          assert.equal(preview.scopeChanges?.find(row => row.reason === "exit")?.valuationDay, "2026-10-14");
          await change(today, "240");
          await check("0", "137", "21", ["-158"]);
        }
        await change(historicalExit ? "2026-10-14" : day, historicalExit ? "161" : "148");
        await check(total, capital, historicalExit ? "24" : "35", [historicalExit ? "-161" : "148"]);
        const saved = await reopen();
        assert.deepEqual(saved, await books.readInvestmentBooks());
        assert.equal(saved?.scopeChanges?.length, historicalExit ? 2 : 1);
      });
    }
  }

  for (const relation of ["同笔", "不同笔", "未核对"] as const) {
    test(`${adapter} 零期初次日纳入 137 并入金 137，${relation}时按明确关联核算`, async t => {
      const { books, manual, snapshots, add, check } = await fixture(t);
      const day = "2026-10-11";
      await books.saveBookRecord(bookId, opening("2026-10-10", "0"), at);
      const id = await add(day);
      await manual.record(id, { day, amount: "137", currency });
      const deposit = { id: "deposit", day, amount: "137", currency, kind: "deposit",
        ...(relation !== "未核对" && { joinSourceId: relation === "同笔" ? id : null }) };
      await books.saveBookRecord(bookId, deposit, at);
      await manual.record(id, { day: today, amount: "183", currency });
      assert.equal((await snapshots.readTrendObservation(day))?.total.CNY, "137");
      assert.equal((await snapshots.readTrendObservation(today))?.total.CNY, "183");
      const state = await books.readInvestmentBooks();
      assert.equal(state.scopeChanges?.[0].amount, "137");
      const startDay = "2026-10-10";
      const points = [{ day: startDay, total: "0" }, { day, total: "137" }, { day: today, total: "183" }];
      const interval = createInvestmentBookIntervalAnalyzer({ bookId, state, startDay, points })(today);
      assert.equal(interval.netCashflow, "137");
      assert.equal(interval.profit, relation === "同笔" ? "46" : relation === "不同笔" ? "-91" : null);
      assert.equal(createInvestmentBookIntervalAnalyzer({ bookId, state, startDay: day, points })(today).profit, "46");
      if (relation === "未核对") assert.equal(interval.returnRatio, null);
      if (relation === "同笔") {
        await check("183", "137", "46", ["0"]);
        await books.saveBookRecord(bookId, deposit, at);
        await assert.rejects(books.saveBookRecord(bookId, { ...deposit, id: "again" }, at), /关联/);
        const record = (await books.readInvestmentBooks()).records.find(row => row.id === deposit.id)!;
        await books.voidBookRecord(bookId, record.id, record, at);
        await check("183", "0", "46", ["137"]);
      } else if (relation === "不同笔") {
        await check("183", "137", "-91", ["137"]);
      } else {
        await check("183", "137", null, [null]);
        const previous = (await books.readInvestmentBooks()).records.find(row => row.id === deposit.id)!;
        await books.saveBookRecord(bookId, { ...deposit, id: "confirm", replacesId: previous.id, previous, joinSourceId: id }, at);
        await check("183", "137", "46", ["0"]);
      }
    });
  }

  test(`${adapter} 同额来源只关联指定的一笔，边界更正后重新核对`, async t => {
    const { books, manual, snapshots, add, check } = await fixture(t);
    const day = "2026-10-11";
    await books.saveBookRecord(bookId, opening("2026-10-10", "0"), at);
    const first = await add(day);
    const second = await add(day);
    assert.notEqual(first, second);
    for (const sourceId of [first, second]) {
      await manual.record(sourceId, { day, amount: "137", currency });
      await manual.record(sourceId, { day: today, amount: "183", currency });
    }
    const deposit = { id: "in", day, amount: "137", kind: "deposit", currency, joinSourceId: second };
    await assert.rejects(books.saveBookRecord(bookId, { ...deposit, joinSourceId: "missing" }, at), /关联来源/);
    await assert.rejects(books.saveBookRecord(bookId, { ...deposit, amount: "136" }, at), /关联来源/);
    await assert.rejects(books.saveBookRecord(bookId, { ...deposit, day: today }, at), /关联来源/);
    await assert.rejects(books.saveBookRecord("crypto", { ...deposit, currency: "USD" }, at), /关联来源/);
    await assert.rejects(books.saveBookRecord(bookId, { ...deposit, kind: "withdrawal" }, at), /只有入金/);
    await books.saveBookRecord(bookId, deposit, at);
    await check("366", "137", "92", ["137", "0"]);
    const record = (await manual.list()).find(row => row.sourceId === second && row.day === day)!;
    await manual.record(second, { day, amount: "148", currency }, record);
    assert.equal((await snapshots.readTrendObservation(day))?.total.CNY, "285");
    await check("366", "137", null, ["137", null]);
    const previous = (await books.readInvestmentBooks()).records.find(row => row.id === deposit.id)!;
    await books.saveBookRecord(bookId, { ...deposit, id: "recheck", replacesId: previous.id, previous, joinSourceId: null }, at);
    await check("366", "137", "-56", ["137", "148"]);
  });

  test(`${adapter} 明确零期初与零余额可计算零盈亏，收益率留空`, async t => {
    const { books, manual, add, check } = await fixture(t);
    await books.saveBookRecord(bookId, opening(today, "0"), at);
    await manual.record(await add(today), { day: today, amount: "0", currency });
    assert.equal((await check("0", "0", "0", []))?.returnRatio, null);
  });

  test(`${adapter} 更正期初日期后，只有期初之后的纳入才调整收益`, async t => {
    const { books, manual, add, check } = await fixture(t);
    const id = await add(today);
    await manual.record(id, { day: today, amount: "110", currency });
    await books.saveBookRecord(bookId, opening(today, "100"), at);
    await check("110", "100", "10", []);
    const original = (await books.readInvestmentBooks()).records[0];
    await books.saveBookRecord(bookId, { ...opening("2026-10-10", "0"), id: "earlier",
      replacesId: original.id, previous: original }, at);
    await check("110", "0", "0", ["110"]);
    const earlier = (await books.readInvestmentBooks()).records.find(row => row.id === "earlier")!;
    await books.saveBookRecord(bookId, { ...opening(today, "100"), id: "later",
      replacesId: earlier.id, previous: earlier }, at);
    await check("110", "100", "10", []);
  });

  test(`${adapter} 历史退出只重算退出前一日的有效手工余额`, async t => {
    const { books, manual, add, check } = await fixture(t);
    const fromDay = "2026-10-11";
    const lastDay = "2026-10-14";
    const toDay = "2026-10-15";
    await books.saveBookRecord(bookId, opening(fromDay, "100"), at);
    const id = await add(fromDay);
    for (const [day, amount] of [[fromDay, "100"], [lastDay, "108"], [toDay, "200"]]) {
      await manual.record(id, { day, amount, currency });
    }
    const [previous] = (await books.readInvestmentBooks()).members;
    await books.confirmBookMember({ ...previous, previous, toDay }, at);
    await check("0", "100", "8", ["-108"]);
    const last = async () => (await manual.list()).find(row => row.day === lastDay)!;
    await manual.record(id, { day: lastDay, amount: "112", currency }, await last());
    await check("0", "100", "12", ["-112"]);
    await manual.delete(id, lastDay, await last());
    await check("0", "100", "0", ["-100"]);
  });

  for (const first of ["期初", "来源"]) {
    for (const principal of ["100", "0"]) {
      test(`${adapter} 先存${first}，同日纳入不重复扣减期初 ${principal} 和首次入金`, async t => {
        const { books, manual, add, check, snapshots } = await fixture(t);
        const save = () => books.saveBookRecord(bookId, opening(today, principal), at);
        if (first === "期初") await save();
        const id = await add(today);
        await manual.record(id, { day: today, amount: "100", currency });
        if (first === "来源") await save();
        if (principal === "0") {
          await books.saveBookRecord(bookId, { id: "in", day: today, kind: "deposit", amount: "100", currency }, at);
        }
        assert.equal((await snapshots.readTrendObservation(today))?.total.CNY, "100");
        assert.equal((await check("100", "100", "0", []))?.returnRatio, "0");
      });
    }

    test(`${adapter} 先存${first}，期初后纳入按手工余额更正、删除与补录重算`, async t => {
      const { books, manual, sources, snapshots, add, check } = await fixture(t);
      const save = () => books.saveBookRecord(bookId, opening("2026-10-10", "0"), at);
      if (first === "期初") await save();
      const day = "2026-10-12";
      const id = await add(day);
      const record = async (date: string) => (await manual.list()).find(row => row.day === date)!;
      await manual.record(id, { day, amount: "100", currency });
      if (first === "来源") await save();
      await manual.record(id, { day: today, amount: "130", currency });
      await check("130", "0", "30", ["100"]);
      await books.saveManualAsset({ entry: "book", sourceId: id, capturedAt: at,
        value: { day, amount: "110", currency }, previous: await record(day) });
      assert.equal((await snapshots.readTrendObservation(day))?.total.CNY, "110");
      await check("130", "0", "20", ["110"]);
      await manual.delete(id, day, await record(day));
      assert.equal((await snapshots.readTrendObservation(day))?.sources.length ?? 0, 0);
      await check("130", "0", null, [null]);
      await manual.record(id, { day, amount: "120", currency });
      await check("130", "0", "10", ["120"]);
      const [previous] = (await books.readInvestmentBooks()).members;
      await books.confirmBookMember({ ...previous, previous, toDay: today }, at);
      await check("0", "0", "10", ["120", "-130"]);
      await manual.record(id, { day: today, amount: "140", currency }, await record(today));
      assert.equal((await sources.get(id))?.snapshot.total.amount, "140");
      assert.equal((await snapshots.readTrendObservation(today))?.total.CNY, "140");
      await check("0", "0", "20", ["120", "-140"]);
      await manual.delete(id, today, await record(today));
      assert.equal((await snapshots.readTrendObservation(today))?.total.CNY, "120");
      await check("0", "0", "0", ["120", "-120"]);
    });
  }
}
