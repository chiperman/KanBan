import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { bookConversion } from "@/domain/investment-performance";
import { bookRatesByDay, projectPortfolioHistory, portfolioSourceAt } from "../portfolio-inputs";
import { buildSnapshotFromPositions, longbridgeReferenceRates } from "@/domain/valuation";
import { SESSION_IDLE_TIMEOUT_MS } from "@/shared/session-policy";
import { createSession, destroySession, lookupSession, touchSession } from "../auth/session";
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

test("账户选择或受限授权不能读取整本收益或历史总览；合法追问仍使用原来的范围", async t => {
  const { db, query, grant } = await fixture(t);
  const { broker, scope } = await accounts(db);
  for (const kind of ["performance", "trend"]) {
    query("overview", { ...all, scope });
    assert.throws(() => query(kind), /指定账户不支持/);
    assert.throws(() => query(kind, { ...all, scope }), /指定账户不支持/);
  }
  assert.throws(() => query("trend", { ...all, scope: { kind: "book", id: "us-stocks" } }), /仅支持/);
  grant({ session, accounts: [broker.id] });
  assert.throws(() => query("performance", { ...all, scope: { kind: "book", id: "us-stocks" } }), /未授权/);
  assert.throws(() => query("trend", all), /未授权/);
});

test("只读 preview 复算未落库的旧资金，保留旧助手历史及数据库版本，写锁占用下可查询", async t => {
  const { db, databasePath, observer, query } = await fixture(t);
  await db.createManualAssetSource({ label: "private-manual" }, at);
  const [source] = await db.listSources();
  await db.saveSourceInvestmentRecord(source.id, {
    id: "old-opening", kind: "opening", day: "2026-12-25", amount: "100", currency: "CNY",
  }, at);
  await db.saveSourceInvestmentRecord(source.id, {
    id: "old-valuation", kind: "valuation", day, amount: "120", currency: "CNY",
  }, at);
  await db.setAssetSourceManualClass(source.id, "securities");
  assert.equal(await db.readStoredInvestmentBooks(), undefined);
  const writer = new DatabaseSync(databasePath);
  writer.exec(`CREATE TABLE assistant_turns (
    conversation TEXT NOT NULL, turn INTEGER NOT NULL, version TEXT NOT NULL, model TEXT NOT NULL,
    updated_at TEXT NOT NULL, question TEXT NOT NULL, answer_json TEXT NOT NULL CHECK(json_valid(answer_json)),
    PRIMARY KEY(conversation, turn)) STRICT;
    INSERT INTO assistant_turns VALUES ('private-id',1,'1','private-model','2026','private-question','{}');
    BEGIN IMMEDIATE`);
  const before = observer.prepare("PRAGMA data_version").get();
  try {
    const input = { ...all, start: "2026-12-25", currency: "CNY", scope: { kind: "book", id: "a-shares" } };
    const { result, summary } = query("performance", input);
    assert.ok(result.kind === "performance");
    assert.equal(result.total, "120");
    assert.equal(result.profit, "20");
    assert.equal(result.returnRatio, "0.2");
    assert.doesNotMatch(summary, /private|old-opening|old-valuation/);
    const missing = query("performance", { currency: "HKD" }).result;
    assert.ok(missing.kind === "performance");
    assert.equal(missing.issue, "missing-rate");
    assert.equal(missing.total, null);
    assert.equal(missing.profit, null);
    assert.equal(await db.readStoredInvestmentBooks(), undefined);
    assert.deepEqual(observer.prepare("PRAGMA data_version").get(), before);
    assert.equal(observer.prepare("SELECT question FROM assistant_turns").get()?.question, "private-question");
  } finally {
    writer.exec("ROLLBACK");
    writer.close();
  }
  const persisted = await db.readInvestmentBooks();
  assert.deepEqual(persisted.records.map(row => row.amount).sort(), ["100", "120"]);
  assert.equal(JSON.parse(query("performance", { currency: "CNY" }).summary).profit, "20");
  assert.deepEqual(await db.readStoredInvestmentBooks(), persisted);
});

test("收益按上海期末日正反报价择新，过滤未来汇率，未观测日不套用今天或前日价格", async t => {
  const { db, query } = await fixture(t);
  const start = "2026-12-23";
  const end = "2026-12-25";
  for (const [date, kind, amount] of [[start, "opening", "100"], [end, "valuation", "120"], ["2026-12-26", "valuation", "130"]]) {
    await db.saveBookRecord("us-stocks", { id: date, kind, day: date, amount, currency: "USD", valuationSource: kind === "valuation" ? "manual" : undefined }, at);
  }
  const rate = { baseCurrency: "USD", quoteCurrency: "CNY", source: "private-rate" };
  await db.createManualAssetSource({ label: "现金" }, at);
  const [cash] = await db.listSources();
  await db.recordManualAssetSource(cash.id, { day: end, amount: "10", currency: "USD" }, at);
  const observation = await db.readDailyAssetTrendObservation(end);
  assert.ok(observation);
  await db.recordDailyAssetObservation({
    ...observation,
    exchangeRates: [
      { ...rate, rate: "7", observedAt: end + "T01:00:00Z" },
      { ...rate, baseCurrency: "CNY", quoteCurrency: "USD", rate: "0.125", observedAt: end + "T02:00:00Z" },
      { ...rate, rate: "99", observedAt: end + "T16:00:00Z" },
      { ...rate, quoteCurrency: "HKD", rate: "8", observedAt: end + "T16:00:00Z" },
    ],
  }, false);
  const input = { ...all, start, end, currency: "CNY", scope: { kind: "book", id: "us-stocks" } };
  const raw = await db.listDailyAssetTrendObservations();
  const { scoped } = projectPortfolioHistory({
    now: new Date(at), sources: [portfolioSourceAt(cash, new Date(at))], currentDay: day, state: { members: [] },
    manualRecords: await db.listManualAssetRecords(),
  }, raw, []);
  const rates = bookRatesByDay(scoped);
  assert.equal(bookConversion("CNY", rates, day, [])("120", "USD", end), "960");
  assert.equal(bookConversion("HKD", rates, day, [])("120", "USD", end), null);
  assert.equal(raw.find(row => row.day === end)?.exchangeRates?.length, 4, "不得覆写原始报价");
  const selected = query("performance", input);
  assert.equal(selected.result.total, "960");
  assert.equal(JSON.parse(selected.summary).profit, "160");
  assert.equal(query("performance", { currency: "HKD" }).result.total, null);
  assert.equal(query("performance", { currency: "CNY" }).result.total, "960");
  assert.equal(query("performance", { end: "2026-12-26" }).result.total, null);
  assert.equal(query("performance", { currency: "USD" }).result.total, "130");
});

test("当日工作台和助手在择新前排除晚一秒及上海次日报价，保留同日有效汇率", async t => {
  const { db, query } = await fixture(t);
  const { broker, scope } = await accounts(db);
  const [rate] = broker.snapshot.exchangeRates;
  broker.snapshot.exchangeRates.push({ ...rate, rate: "99", observedAt: day + "T16:00:00Z" });
  broker.snapshot.exchangeRates.push({ ...rate, rate: "9", observedAt: "2026-12-27T16:05:01Z" });
  await db.updateSource(broker);
  const current = portfolioSourceAt(broker, new Date(at));
  const convert = bookConversion("CNY", {}, day, longbridgeReferenceRates([current]));
  assert.equal(convert("60000", "USD", day), "420000");
  assert.equal(query("overview", { ...all, currency: "CNY", scope }).result.total, "420000");
  broker.snapshot.exchangeRates = broker.snapshot.exchangeRates.slice(1);
  await db.updateSource(broker);
  assert.equal(query("overview").result.total, null, "仅有未来报价时不折算");
});

async function sessionFixture(t: test.TestContext) {
  const { db, databasePath, observer } = await fixture(t);
  const { scope } = await accounts(db);
  let now = new Date(at);
  let allowed: readonly string[] = scope.ids;
  function login() {
    const token = createSession("owner-private", now);
    t.after(() => destroySession(token));
    return token;
  }
  let token = login();
  const conversation = () => createAssistantConversation({
    databasePath, now: () => now,
    authorize() {
      const session = lookupSession(token, now);
      return session && { session, accounts: allowed };
    },
  });
  return {
    conversation, input: { ...all, scope, trial }, observer,
    token: () => token, logout: () => destroySession(token),
    login: () => { token = login(); },
    advance(ms: number) { now = new Date(now.getTime() + ms); },
    revoke() { allowed = []; },
  };
}

for (const lockedQuery of [false, true]) {
  test("助手同毫秒销毁重登不能继承试算，锁屏期间" + (lockedQuery ? "有查询" : "无查询"), async t => {
    const auth = await sessionFixture(t);
    const first = auth.token();
    const query = auth.conversation();
    const version = () => auth.observer.prepare("PRAGMA data_version").get();
    const before = version();
    assert.equal(JSON.parse(query("scenario", auth.input).summary).after, "52000.00");
    auth.logout();
    assert.equal(lookupSession(first, new Date(at)), null);
    if (lockedQuery) assert.throws(() => query("scenario"), /登录/);
    auth.login();
    assert.ok(first !== auth.token());
    assert.equal(lookupSession(auth.token(), new Date(at))?.authenticatedAt.toISOString(), new Date(at).toISOString());
    assert.throws(() => query("scenario"), /登录/);
    assert.throws(() => query("scenario", auth.input), /登录/);
    const fresh = auth.conversation();
    assert.throws(() => fresh("scenario"), /选择/);
    assert.equal(JSON.parse(fresh("scenario", auth.input).summary).after, "52000.00");
    assert.deepEqual(version(), before);
  });
}

test("助手同毫秒并存的真实会话即使权限完全相同也不能互用查询", async t => {
  const auth = await sessionFixture(t);
  const first = auth.token();
  const query = auth.conversation();
  query("scenario", auth.input);
  auth.login();
  assert.ok(lookupSession(first, new Date(at)));
  assert.ok(lookupSession(auth.token(), new Date(at)));
  assert.throws(() => query("scenario"), /登录/);
  assert.throws(() => query("overview", auth.input), /登录/);
});

test("助手真实会话续期保留试算，撤权及超时拒绝，返回值、摘要、错误和日志不含会话凭据", async t => {
  const auth = await sessionFixture(t);
  const query = auth.conversation();
  const token = auth.token();
  const methods = ["log", "info", "warn", "error", "debug"] as const;
  const logs = methods.map(method => t.mock.method(console, method, () => undefined));
  const result = query("scenario", auth.input);
  auth.advance(1);
  assert.ok(touchSession(token, new Date(Date.parse(at) + 1)));
  assert.deepEqual(query("scenario"), result);
  const visible = JSON.stringify(result);
  assert.ok(!visible.includes(token) && !/owner-private|session|authenticatedAt|lastActivityAt|cookie/i.test(visible));
  auth.revoke();
  assert.throws(() => query("scenario"), /未授权/);
  auth.advance(SESSION_IDLE_TIMEOUT_MS);
  assert.throws(() => query("scenario", auth.input), (error: Error) =>
    error.message.includes("登录") && !String(error.stack).includes(token));
  assert.ok(logs.every(log => log.mock.callCount() === 0));
});
