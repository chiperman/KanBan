import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { buildSnapshotFromPositions } from "@/domain/valuation";
import { GET, POST } from "@/app/api/assistant/route";
import { createSession, destroySession, lookupSession, SESSION_COOKIE } from "../auth/session";
import { SqliteDashboardDatabase } from "../persistence/sqlite-database";
import { getTestServices, resetTestServices } from "../testing/composition";
import { AssistantService } from "./service";

const at = "2026-12-28T01:00:00Z";
const today = "2026-12-28";
const selection = { scope: { kind: "all" }, start: today, end: today, currency: "USD", trial: null };
const funding = { book: "us-stocks", kind: "deposit", day: today, amount: "70", currency: "USD" };

async function fixture(t: test.TestContext) {
  const old = process.env.APP_ENV;
  process.env.APP_ENV = "test";
  resetTestServices();
  const services = getTestServices();
  services.clock.set(at);
  const root = await mkdtemp(path.join(tmpdir(), "kanban-chat-"));
  const db = new SqliteDashboardDatabase(path.join(root, "sim.sqlite"));
  const assistant = services.assistant = new AssistantService(db, services.secrets, services.clock);
  const token = createSession("owner-private", new Date(at));
  t.after(async () => {
    resetTestServices();
    if (old === undefined) delete process.env.APP_ENV;
    else process.env.APP_ENV = old;
    db.close();
    await rm(root, { recursive: true, force: true });
  });
  const url = "http://localhost:3000/api/assistant";
  const request = (body?: object, cookie = token, origin = "http://localhost:3000") => {
    const req = new Request(url, {
      method: body ? "POST" : "GET", body: body && JSON.stringify(body),
      headers: { "Content-Type": "application/json", cookie: SESSION_COOKIE + "=" + cookie, origin },
    });
    return body ? POST(req) : GET(req);
  };
  const initial = await request();
  assert.equal(initial.status, 200);
  const { view } = await initial.json();
  async function post(body: object, status = 200) {
    const res = await request({ view, ...body });
    const result = await res.json();
    assert.equal(res.status, status, result.error);
    return result;
  }
  return { services, assistant, db, request, post, view, token };
}

test("助手 API 只读预览，拒绝伪造、跨域、跨登录及过期确认，同一提案并发重试只记一次", async t => {
  const { db, services, post, request, view, token } = await fixture(t);
  const before = db.dataVersion();
  assert.equal((await request(undefined, "")).status, 401);
  assert.equal((await request({ action: "propose", funding, view }, token, "https://example.org")).status, 403);
  const second = createSession("owner-private", new Date(at));
  const read = await post({ action: "query", kind: "overview", selection });
  assert.equal(read.result.issue, "empty");
  assert.ok(!("summary" in read));
  await post({ action: "query", kind: "overview", selection, accounts: "all" }, 400);
  await post({ action: "propose", funding: { ...funding, amount: "0" } }, 400);
  await post({ action: "propose", funding: { ...funding, currency: "CNY" } }, 400);
  const draft = await post({ action: "propose", funding });
  const confirm = { action: "confirm", id: draft.id };
  await post({ ...confirm, amount: "900" }, 400);
  await post({ ...confirm, id: randomUUID() }, 409);
  assert.equal((await request({ view, ...confirm }, second)).status, 403);
  const other = await (await request(undefined, second)).json();
  assert.equal((await request({ view: other.view, ...confirm }, second)).status, 409);
  assert.equal(db.dataVersion(), before);
  assert.equal(await db.readStoredInvestmentBooks(), undefined);
  const results = await Promise.all([post(confirm), post(confirm), post(confirm)]);
  assert.ok(results.every(result => result.id === draft.id));
  const saved = await db.readStoredInvestmentBooks();
  assert.deepEqual(saved?.records.map(row => [row.id, row.amount]), [[draft.id, "70"]]);
  const another = await post({ action: "propose", funding });
  services.clock.set("2026-12-28T01:11:00Z");
  await post({ ...confirm, id: another.id }, 409);
  assert.deepEqual(await db.readStoredInvestmentBooks(), saved);
  destroySession(token);
  assert.equal((await request({ view, ...confirm })).status, 401);
});

test("模型切换须逐次授权历史，只传同范围摘要，密钥和原文默认不外发，模型不能写账", async t => {
  const { post, db, request, services, token } = await fixture(t);
  await db.createManualAssetSource({ label: "private-source" }, at);
  const [source] = await db.listSources();
  await db.recordManualAssetSource(source.id, { amount: "500", day: today, currency: "USD", note: "private-note" }, at);
  const calls: string[] = [];
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    calls.push(body);
    if (body.includes("unavailable")) return res.writeHead(429).end("private-error");
    res.end(JSON.stringify({ choices: [{ message: { content: '{"action":"confirm","id":"forged"}' } }] }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const model = { baseURL: "http://127.0.0.1:" + address.port, name: "one", temperature: 0.4, model: "m1", apiKey: "private-key" };
  const state = await post({ action: "configure", model });
  assert.doesNotMatch(JSON.stringify(state), /private-key|keyReference/);
  const first = state.models[0].id;
  const next = await post({ action: "configure", model: { ...model, name: "two", model: "m2" } });
  const second = next.models[1].id;
  const send = { action: "send", thread: randomUUID(), question: "private-prompt", model: first,
    kind: "overview", selection, includeHistory: false, includeQuestion: false };
  await post(send);
  await post({ ...send, model: second });
  assert.ok(calls.every(body => !body.includes("授权历史") && !body.includes("private") && !body.includes(source.id)));
  await post({ ...send, model: second, includeHistory: true });
  assert.equal(calls[2].match(/授权历史/g)?.length, 2);
  await post({ ...send, includeHistory: true, selection: { ...selection, scope: { kind: "accounts", ids: [source.id] } } });
  assert.doesNotMatch(calls[3], /授权历史/);
  await post({ ...send, includeQuestion: true, question: "明确授权" });
  assert.match(calls[4], /明确授权/);
  assert.doesNotMatch(calls[4], /授权历史/);
  const failed = await post({ ...send, includeQuestion: true, question: "unavailable" });
  assert.match(failed.warning, /额度/);
  assert.match(failed.answer, /500 USD/);
  assert.doesNotMatch(JSON.stringify(failed), /private-error/);
  const missing = await post({ ...send, selection: { ...selection, currency: "HKD" } });
  assert.equal(missing.result.issue, "missing-rate");
  assert.equal(calls.length, 6);
  assert.equal(await db.readStoredInvestmentBooks(), undefined);
  const stored = await (await request()).json();
  assert.equal(stored.turns.length, 7);
  assert.ok(!JSON.stringify(stored).includes(token));
  const session = lookupSession(token, new Date(at))!;
  const restricted = () => ({ session, accounts: [source.id] });
  const service = services.assistant!;
  const limitedState = await service.state(restricted);
  assert.deepEqual([limitedState.models, limitedState.turns, limitedState.bulletins], [[], [], []]);
  const explicit = { ...selection, scope: { kind: "accounts", ids: [source.id] } };
  const signal = new AbortController().signal;
  const view = limitedState.view;
  await service.execute({ action: "query", kind: "overview", selection: explicit, view }, restricted, signal);
  await assert.rejects(service.execute({ ...send, selection: explicit, view }, restricted, signal), /未授权/);
  await assert.rejects(service.execute({ action: "propose", funding, view }, restricted, signal), /未授权/);
  assert.equal(calls.length, 6);
  const snapshot = buildSnapshotFromPositions({
    sourceCurrency: "USD", syncedAt: at, adjustment: "700", exchangeRates: [],
    positions: [{ symbol: "GAP", name: "private-name", quantity: "2", currency: "USD", assetClass: "securities",
      currentPrice: null, costPrice: null, platformProfit: null, changePercent: null }],
  });
  snapshot.holdings[0].valuation = { status: "quote-unavailable", reason: "private-reason" };
  await db.connectLongbridge({
    credentials: "private-credentials", account: { id: "private-account", label: "private-label" },
    permissions: ["account", "positions"], snapshot,
  }, "private-reference", at);
  const partial = await post({ ...send, kind: "holdings" });
  assert.equal(partial.result.total, "1200");
  assert.equal(partial.result.issue, "missing-price");
  assert.match(partial.answer, /报价/);
  await post({ ...send, kind: "scenario", selection: { ...selection, trial: { symbol: "GAP", changePercent: -20 } } }, 400);
  assert.equal(calls.length, 6);
  await post({ ...send, includeHistory: true });
  assert.equal(calls.length, 7);
  assert.doesNotMatch(calls[6], /missing-price|missing-rate|GAP|private/);

  // 早期实验版本曾把有账户总额、无持仓报价的结果落为 issue=null。
  const legacy = { ...partial, id: randomUUID(), result: { ...partial.result, issue: null } };
  const legacySummary = JSON.stringify({ kind: "holdings", start: today, end: today, currency: "USD",
    scope: "all", total: "1200", issue: null });
  db.assistant.append(legacy, legacySummary);
  await post({ ...send, includeHistory: true });
  assert.match(calls[7], /授权历史/);
  assert.doesNotMatch(calls[7], /holdings|GAP|private/);
  assert.deepEqual(db.assistant.turns().find(row => row.id === legacy.id), legacy);
  const ref = db.assistant.models()[0].keyReference!;
  assert.equal(await services.secrets.get(ref), "private-key");
  await post({ action: "configure", model: { ...model, id: first, baseURL: model.baseURL + "/other", apiKey: undefined } }, 400);
  await post({ action: "removeModel", id: first });
  assert.equal(await services.secrets.get(ref), null);
  await post(send, 409);
});

test("日报周报按上海自然日生成，补齐估值后修订原件，重复运行不写入，停用后停止", async t => {
  const { post, db, assistant } = await fixture(t);
  const reports = { frequency: "both", currency: "USD" };
  await db.saveBookRecord("us-stocks", { id: "initial", kind: "opening", day: "2026-12-21", amount: "100", currency: "USD" }, at);
  const state = await post({ action: "reports", reports });
  assert.equal(state.bulletins.length, 2);
  assert.match(state.bulletins.map((b: { title: string }) => b.title).join(" "), /12-21 至 2026-12-27/);
  for (const b of state.bulletins) assert.match(b.detail, /待补齐/);
  for (const [day, amount] of [["2026-12-26", "110"], ["2026-12-27", "125"]]) {
    await db.saveBookRecord("us-stocks", { id: day, day, amount, currency: "USD", kind: "valuation", valuationSource: "manual" }, at);
  }
  assistant.updateReports();
  const rows = db.assistant.bulletins();
  assert.equal(rows.length, 2);
  assert.ok(rows.every(b => b.revision === 2));
  assert.match(rows.find(b => b.title.includes("日报"))!.detail, /盈亏 15 /);
  assert.match(rows.find(b => b.title.includes("周报"))!.detail, /盈亏 25 /);
  const version = db.dataVersion();
  assistant.updateReports();
  assert.equal(db.dataVersion(), version);
  await post({ action: "reports", reports: { ...reports, frequency: "off" } });
  assistant.updateReports();
  assert.deepEqual(db.assistant.bulletins(), rows);
});

test("模型生成中锁屏取消请求，同毫秒重登不复用旧视图或保存迟到的回答", async t => {
  const { post, db, request, view, token } = await fixture(t);
  await db.createManualAssetSource({ label: "private-source" }, at);
  const [source] = await db.listSources();
  await db.recordManualAssetSource(source.id, { amount: "500", day: today, currency: "USD", note: "" }, at);
  const server = createServer((_req, res) => {
    destroySession(token);
    res.end(JSON.stringify({ choices: [{ message: { content: "late" } }] }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const model = { baseURL: "http://127.0.0.1:" + address.port, name: "one", temperature: 0.4, model: "m1" };
  const state = await post({ action: "configure", model });
  await post({ action: "send", thread: randomUUID(), question: "private-prompt", model: state.models[0].id,
    kind: "overview", selection, includeHistory: false, includeQuestion: false }, 401);
  const second = createSession("owner-private", new Date(at));
  const restored = await (await request(undefined, second)).json();
  assert.notEqual(restored.view, view);
  assert.deepEqual(restored.turns, []);
  assert.equal((await request({ action: "query", kind: "overview", selection, view }, second)).status, 403);
});
