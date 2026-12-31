import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { buildSnapshotFromPositions } from "@/domain/valuation";
import { SqliteDashboardDatabase } from "../persistence/sqlite-database";
import { createAssistantConversation } from "./query";
import type { Access } from "./context";

const at = "2026-12-27T16:05:00Z";
const day = "2026-12-28";
const all = { scope: { kind: "all" }, start: day, end: day, currency: "USD" };
const session = { ownerId: "owner-private", authenticatedAt: new Date(at), lastActivityAt: new Date(at) };
const trial = { symbol: "NVDA", changePercent: -20 };

async function fixture(t: test.TestContext) {
  const dir = await mkdtemp(path.join(tmpdir(), "kanban-assistant-"));
  const databasePath = path.join(dir, "test.sqlite");
  const db = new SqliteDashboardDatabase(databasePath);
  const observer = new DatabaseSync(databasePath, { readOnly: true });
  t.after(async () => {
    observer.close();
    db.close();
    await rm(dir, { recursive: true, force: true });
  });
  let access: Access | null = { session, accounts: "all" };
  let time = at;
  const conversation = () => createAssistantConversation({
    databasePath, now: () => new Date(time), authorize: () => access,
  });
  return {
    db, databasePath, observer, conversation, query: conversation(),
    grant(next: Access | null) { access = next; },
    setTime(next: string) { time = next; },
  };
}

async function accounts(db: SqliteDashboardDatabase) {
  const snapshot = buildSnapshotFromPositions({
    sourceCurrency: "USD", syncedAt: at, adjustment: "20000",
    exchangeRates: [{ baseCurrency: "USD", quoteCurrency: "CNY", rate: "7", source: "private-fx", observedAt: at }],
    positions: [{
      symbol: "NVDA", name: "private-name", quantity: "250", currency: "USD", assetClass: "securities",
      currentPrice: { amount: "160", currency: "USD" }, priceSource: "private-quote", pricedAt: at,
      costPrice: "123.45", platformProfit: null, changePercent: null,
    }],
  });
  await db.connectLongbridge({
    credentials: "private-credentials", account: { id: "private-account", label: "private-label" },
    permissions: ["account", "positions"], snapshot,
  }, "private-reference", at);
  const [broker] = await db.listSources();
  await db.createManualAssetSource({ label: "private-wallet" }, at);
  const cash = (await db.listSources()).find(source => source.kind === "manual")!;
  await db.recordManualAssetSource(cash.id, { day, amount: "40000", currency: "USD", note: "private-note" }, at);
  return { broker, cash, scope: { kind: "accounts", ids: [broker.id] } };
}

test("助手逐轮核对服务端授权，混入未授权、空范围、权限收回或失效登录均不能沿用全部账户", async t => {
  const { db, grant, query, conversation } = await fixture(t);
  const { broker, cash, scope } = await accounts(db);
  assert.throws(() => query("overview"), /选择/);
  assert.equal(query("overview", all).result.total, "100000");
  for (const ids of [[], [broker.id, broker.id], [broker.id, "missing"], [" "], [null]]) {
    assert.throws(() => query("overview", { ...all, scope: { kind: "accounts", ids } }), /选择|不可用/);
    assert.throws(() => query("overview"), /选择/);
  }
  grant({ session, accounts: [broker.id] });
  assert.throws(() => query("overview", all), /未授权/);
  assert.throws(() => query("holdings", { ...all, scope: { ...scope, ids: [broker.id, cash.id] } }), /未授权/);
  assert.equal(query("overview", { ...all, scope }).result.total, "60000");
  grant({ session, accounts: [] });
  assert.throws(() => query("overview"), /未授权/);
  grant(null);
  assert.throws(() => query("overview", all), /登录/);
  grant({ session: { ...session, authenticatedAt: new Date(day) }, accounts: "all" });
  assert.throws(() => query("overview", all), /登录/);
  assert.throws(() => conversation()("overview"), /选择/);
});

test("助手试算只叠加市值变化，按上海日继承条件，外发白名单不含本机明细", async t => {
  const { db, query, conversation, setTime } = await fixture(t);
  const { scope } = await accounts(db);
  const first = query("scenario", { ...all, scope, trial });
  assert.deepEqual(JSON.parse(first.summary), {
    kind: "scenario", start: day, end: day, currency: "USD", scope: "accounts",
    total: "60000", changePercent: -20, impact: "-8000.00", after: "52000.00",
  });
  scope.ids.length = 0;
  first.selection.trial!.changePercent = 100;
  const next = query("scenario", { currency: "CNY" });
  assert.equal(JSON.parse(next.summary).after, "364000.00");
  const holdings = query("holdings");
  assert.ok(holdings.result.kind === "holdings");
  assert.equal(holdings.result.positions[0].value, "280000");
  assert.doesNotMatch(holdings.summary, /private|NVDA|250|123\.45|280000|positions|credential|accountId/);
  assert.throws(() => conversation()("scenario"), /选择/);
  assert.equal(JSON.parse(query("scenario", { scope: all.scope, currency: "USD" }).summary).after, "92000.00");
  setTime("2026-12-28T16:00:00Z");
  assert.throws(() => query("scenario"), /今天/);
});

test("助手拒绝写动作、附加字段、日期和币种错误，不用未选账户的汇率", async t => {
  const { db, query, observer } = await fixture(t);
  const { cash } = await accounts(db);
  const before = observer.prepare("PRAGMA data_version").get();
  for (const kind of ["deposit", "record", "sync", "delete", "execute", { kind: "overview", scope: "all" }]) {
    assert.throws(() => query(kind, all), /不支持/);
  }
  for (const patch of [
    { account: cash.id }, { scope: { kind: "all", ids: [] } }, { start: "2026-02-29" },
    { end: "2026-12-27" }, { end: "2026-12-29" }, { currency: "EUR" }, { trial: { ...trial, changePercent: -101 } },
  ]) assert.throws(() => query("overview", { ...all, ...patch }));
  const { result } = query("overview", { ...all, currency: "CNY", scope: { kind: "accounts", ids: [cash.id] } });
  assert.deepEqual(result, { kind: "overview", issue: "missing-rate", total: null });
  assert.deepEqual(observer.prepare("PRAGMA data_version").get(), before);
});
