import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { includedInPortfolio } from "@/domain/account-portfolio";
import { isRefreshableAssetSource } from "@/domain/asset-sources";
import { buildDailyAssetSnapshot } from "@/domain/daily-asset-snapshots";
import { buildTotalValuation } from "@/domain/valuation";
import type { AppServices } from "./app-services";

const hook = registerHooks({ resolve(specifier, context, nextResolve) {
  return nextResolve(specifier === "next/headers" ? "next/headers.js" : specifier, context);
} });
const { SqliteDashboardDatabase } = await import("./persistence/sqlite-database");
const { getTestServices, resetTestServices } = await import("./testing/composition");
const { GET, POST } = await import("../app/api/investment-books/route");
const { PATCH: patchSource, DELETE: deleteSource } = await import("../app/api/asset-sources/[id]/route");
const { DatabaseAssetSourceLifecycle } = await import("./source-connections");
const { POST: legacyPost } = await import("../app/api/investment-cashflows/route");
const { PATCH: legacyPatch, DELETE: legacyDelete } = await import("../app/api/investment-cashflows/[id]/route");
hook.deregister();

test("三本账 API 拒绝未登录、跨站及错误资产入口，资金与资产独立保存，旧入口停止写入", async () => {
  const previous = process.env.APP_ENV;
  process.env.APP_ENV = "test";
  const root = await mkdtemp(path.join(tmpdir(), "kanban-books-route-"));
  const db = new SqliteDashboardDatabase(path.join(root, "data.sqlite"));
  const at = "2026-10-18T08:00:00Z";
  try {
    await db.createManualAssetSource({ label: "A股" }, at);
    const [source] = await db.listSources();
    resetTestServices();
    const services: AppServices = getTestServices();
    services.investmentBooks = db;
    services.clock = { now: () => new Date(at) };
    services.manualAssetRecords = {
      create: input => db.createManualAssetSource(input, at),
      list: () => db.listManualAssetRecords(),
      record: (id, input) => db.recordManualAssetSource(id, input, at),
      delete: (id, day, previous) => db.deleteManualAssetSourceRecord(id, day, previous, at),
    };
    let signedIn = false;
    services.auth = { currentSession: async () => signedIn ? {
      ownerId: "owner", authenticatedAt: new Date(at), lastActivityAt: new Date(at),
    } : null };
    const request = (body: unknown, headers: Record<string, string> = {}) => new Request("http://localhost:3101/api/investment-books", {
      method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body),
    });
    const deposit = { action: "save", bookId: "crypto", record: {
      id: "deposit", day: "2026-10-18", kind: "deposit", amount: "10", currency: "USD",
    } };
    assert.equal((await GET()).status, 401);
    assert.equal((await POST(request(deposit))).status, 401);
    assert.equal(await db.readStoredInvestmentBooks(), undefined);
    signedIn = true;
    assert.equal((await POST(request(deposit, { origin: "https://other.example" }))).status, 403);
    assert.equal((await POST(request(deposit, { "sec-fetch-site": "cross-site" }))).status, 403);
    assert.equal(await db.readStoredInvestmentBooks(), undefined);
    await db.setAssetSourceManualClass(source.id, "securities");
    const previous = { fromDay: "2026-10-18", toDay: null, confirmed: false };
    assert.deepEqual((await db.readStoredInvestmentBooks())?.members, [
      { sourceId: source.id, bookId: "a-shares", ...previous },
    ]);
    assert.equal((await POST(request({ ...deposit, bookId: "missing" }))).status, 400);
    assert.equal((await POST(request(null))).status, 400);
    for (const bookId of ["us-stocks", "crypto"]) {
      assert.equal((await POST(request({ action: "asset", bookId, sourceId: source.id, day: "2026-10-18", amount: "120", currency: "CNY" }))).status, 400);
    }
    assert.equal((await POST(request(deposit, { origin: "http://localhost:3101" }))).status, 200);
    assert.equal((await POST(request(deposit))).status, 200);
    assert.equal((await POST(request({
      action: "member",
      bookId: "a-shares",
      sourceId: source.id,
      fromDay: "2026-10-19",
      toDay: null,
      previous,
    }))).status, 400, "来源范围使用请求时钟拒绝未来日期");
    const read = await GET();
    assert.equal(read.headers.get("cache-control"), "no-store");
    assert.equal((await read.json()).state.records.length, 1);
    assert.equal((await POST(request({ action: "save", bookId: "crypto", record: { ...deposit.record, id: "value", kind: "valuation" } }))).status, 400);
    const asset = { action: "asset", bookId: "a-shares", sourceId: source.id, day: "2026-10-18", amount: "120", currency: "CNY" };
    assert.equal((await POST(request(asset))).status, 400, "确认纳入日期前不能从账本写入来源余额");
    assert.equal((await POST(request({
      action: "member", bookId: "a-shares", sourceId: source.id, fromDay: previous.fromDay, toDay: null, previous,
    }))).status, 200);
    assert.equal((await POST(request({ ...asset, currency: "USD" }))).status, 400);
    assert.equal((await POST(request(asset))).status, 200);
    const [balance] = await db.listManualAssetRecords();
    assert.equal((await POST(request({ ...asset, amount: "125", previous: balance }))).status, 200);
    assert.equal((await db.listManualAssetRecords()).length, 1);
    assert.equal((await db.listManualAssetRecords())[0].amount, "125");
    const { records } = await db.readInvestmentBooks();
    assert.equal(records.length, 1, "资产更新不会隐含新增本金");
    const voidDeposit = { action: "void", bookId: "crypto", id: "deposit", previous: records[0], confirmation: "VOID_RECORD" };
    assert.equal((await POST(request({ ...voidDeposit, confirmation: undefined }))).status, 400);
    assert.equal((await POST(request({ ...voidDeposit, bookId: "us-stocks" }))).status, 400);
    assert.equal((await POST(request({ ...voidDeposit, previous: { ...records[0], amount: "9" } }))).status, 400);
    assert.equal((await POST(request(voidDeposit))).status, 200);
    assert.ok((await db.readInvestmentBooks()).records[0].voidedAt);
    assert.equal((await legacyPost(request({}))).status, 409);
    const context = { params: Promise.resolve({ id: "old" }) };
    assert.equal((await legacyPatch(request({}), context)).status, 409);
    assert.equal((await legacyDelete(request({}), context)).status, 409);
    assert.deepEqual(await db.listInvestmentCashflows(), []);
  } finally {
    db.close(); resetTestServices();
    if (previous === undefined) delete process.env.APP_ENV; else process.env.APP_ENV = previous;
    await rm(root, { recursive: true, force: true });
  }
});

test("停用手工账户保留当前余额与历史，从账户和收益页都须恢复后才能写入", async () => {
  const previous = process.env.APP_ENV;
  process.env.APP_ENV = "test";
  const root = await mkdtemp(path.join(tmpdir(), "kanban-manual-lifecycle-"));
  const db = new SqliteDashboardDatabase(path.join(root, "data.sqlite"));
  const at = "2026-10-18T08:00:00Z";
  const day = "2026-10-18";
  const historyDay = "2026-10-17";
  try {
    await db.createManualAssetSource({
      label: "模拟 A 股", enrollment: { bookId: "a-shares", fromDay: historyDay },
    }, at);
    const [source] = await db.listSources();
    await db.createManualAssetSource({ label: "模拟独立账户" }, at);
    const [, excluded] = await db.listSources();
    await db.setAccountPortfolio(excluded.id, { category: "未归类", included: false });
    await db.recordManualAssetSource(excluded.id, { day, amount: "500", currency: "CNY" }, at);
    const context = { params: Promise.resolve({ id: source.id }) };
    const services: AppServices = getTestServices();
    const secretAccess = async () => { assert.fail("手工账户无需访问凭证存储"); };
    services.assetSourceLifecycle = new DatabaseAssetSourceLifecycle(db, {
      get: secretAccess, put: secretAccess, replace: secretAccess, remove: secretAccess,
    });
    services.assetSources.listConnections = () => db.listSourceConnections();
    services.investmentBooks = db;
    services.clock = { now: () => new Date(at) };
    services.auth = { currentSession: async () => ({
      ownerId: "fixture", authenticatedAt: new Date(at), lastActivityAt: new Date(at),
    }) };
    services.manualAssetRecords.delete = (id, date, saved) => db.deleteManualAssetSourceRecord(id, date, saved, at);

    function request(method: string, pathname: string, body: Record<string, unknown>) {
      return new Request("http://localhost:3101/api/" + pathname, {
        method, headers: { "content-type": "application/json" }, body: JSON.stringify(body),
      });
    }
    const patch = (body: Record<string, unknown>) => patchSource(request("PATCH", "asset-sources/fixture", body), context);
    const remove = (body: Record<string, unknown>) => deleteSource(request("DELETE", "asset-sources/fixture", body), context);
    const book = (body: Record<string, unknown>) => POST(request("POST", "investment-books", { bookId: "a-shares", ...body }));
    const balance = { day, amount: "120", currency: "CNY" };
    const bookBalance = { ...balance, action: "asset", sourceId: source.id };

    assert.equal((await patch({ ...balance, action: "manual-record", day: historyDay, amount: "100" })).status, 200);
    assert.equal((await book(bookBalance)).status, 200);
    const records = async () => (await db.listManualAssetRecords()).filter(row => row.sourceId === source.id);
    const history = async () => ({
      records: await records(),
      observations: await db.listDailyAssetTrendObservations(),
      baselines: await db.listDailyAssetSnapshots(),
      book: await db.readInvestmentBooks(),
    });
    const before = await history();
    const [current] = before.records;
    const sourcesBefore = await db.listSources();
    assert.equal(current.amount, "120");
    assert.equal((await patch({ action: "disconnect" })).status, 200);
    const paused = await db.listSources();
    assert.deepEqual(paused, [{ ...sourcesBefore[0], lifecycle: "disconnected" }, sourcesBefore[1]]);
    assert.deepEqual(await history(), before);
    assert.equal(buildTotalValuation(paused.filter(includedInPortfolio), "CNY", "source").amount, "120");
    assert.deepEqual(buildDailyAssetSnapshot(paused, "2026-10-19T08:00:00Z").sourceScope, [excluded.id]);
    assert.equal(isRefreshableAssetSource(paused[0]), false);

    for (const result of [
      await patch({ ...balance, action: "manual-record", day: "2026-10-16" }),
      await patch({ ...balance, action: "manual-record", amount: "123", previous: current }),
      await book({ ...bookBalance, amount: "125", previous: current }),
      await remove({ action: "manual-record", day, previous: current }),
      await remove({ confirmation: "DELETE_SOURCE_DATA" }),
    ]) {
      assert.equal(result.status, 400);
      assert.match((await result.json()).error, /已停用.*恢复/);
    }
    assert.deepEqual(await history(), before);
    assert.deepEqual(await db.listSources(), paused);

    assert.equal((await patch({ action: "restore" })).status, 200);
    const restored = await db.listSources();
    assert.deepEqual(restored, [{ ...sourcesBefore[0], lifecycle: "connected" }, sourcesBefore[1]]);
    assert.deepEqual(await history(), before);
    assert.equal(isRefreshableAssetSource(restored[0]), false);
    assert.equal((await book({ ...bookBalance, amount: "125", previous: current })).status, 200);
    const [corrected] = await records();
    assert.equal(corrected.amount, "125");
    assert.equal((await remove({ action: "manual-record", day, previous: corrected })).status, 200);
    assert.equal((await db.listSources())[0].snapshot.total.amount, "100");
    assert.equal((await patch({ ...balance, action: "manual-record" })).status, 200);
  } finally {
    db.close();
    resetTestServices();
    if (previous === undefined) delete process.env.APP_ENV; else process.env.APP_ENV = previous;
    await rm(root, { recursive: true, force: true });
  }
});
