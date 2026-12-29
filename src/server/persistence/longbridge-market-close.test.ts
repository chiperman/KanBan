import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { readMarketCloses } from "../../../plugins/longbridge/src/market-close";
import { verifiedClose, type MarketCloseResult } from "../../../plugins/sdk/longbridge-market-close";
import { connectionReference } from "@/server/asset-sources/longbridge-connection";
import { LongbridgeDailyAssets } from "@/server/asset-sources/longbridge-daily-assets";
import { analyzeInvestmentBook, automaticBookValues } from "@/domain/investment-books";
import { projectSourceHistory } from "@/domain/source-history-projection";
import { projectTotalAssetTrendObservations, scopeAssetObservations } from "@/domain/total-asset-trend";
import { SqliteDashboardDatabase } from "./sqlite-database";

const day = "2026-11-25", now = "2026-11-26T06:00:00.000Z";
const proof = { issued: "2026-11-26", digest: "a".repeat(64), hkd: "780", cash: "80", marketValue: "700",
  usdHkd: "7.80", tradeDay: day, settlementDays: ["2026-11-27"] };
const official: MarketCloseResult = { day, session: "regular", evidence: proof };
const read = async (args: string[]) => {
  if (args[0] === "trading") return args[2] === "US"
    ? { trading_days: [day, "2026-11-30"], half_trading_days: ["2026-11-27"] }
    : { trading_days: [day, "2026-11-26", "2026-11-27", "2026-11-30"], half_trading_days: [] };
  if (args[1] === "list") return [{ date: "20261126", file_key: "fixture", format: "json" }];
  return { asset: [{ currency: "HKD", ledger_amount: "80", market_value: "700", total: "780" }],
    account_balances: [{ currency: "USD", standard_currency: "HKD", rate: "7.80" }],
    option_trades: [{ market: "US", trade_date: "2026.11.25", settle_date: "2026.11.27" }] };
};

test("交易日、出单日、交收日独立，感恩节不估值，提前收市、冬夏令时按美东计算", async () => {
  const rows = await readMarketCloses([day, "2026-11-26", "2026-11-27"], new AbortController().signal, "2026-11-30T06:00:00Z", read);
  assert.deepEqual(rows.map(r => r.session), ["regular", "holiday", "half"]);
  assert.equal(rows[0].evidence?.issued, "2026-11-26");
  assert.deepEqual(rows[0].evidence?.settlementDays, ["2026-11-27"]);
  assert.equal(verifiedClose(rows[0], now)?.closeAt, "2026-11-25T21:00:00.000Z");
  assert.equal(rows[2].gap, "missing");
  assert.throws(() => verifiedClose(rows[2], "2026-11-27T17:59:59Z"));
  assert.equal(verifiedClose(rows[2], "2026-11-27T18:00:00Z"), null);
  const summer = { ...official, day: "2026-07-06", evidence: { ...proof, tradeDay: "2026-07-06", issued: "2026-07-07" } };
  assert.equal(verifiedClose(summer, now)?.closeAt, "2026-07-06T20:00:00.000Z");
  for (const change of [{ hkd: "700" }, { tradeDay: "2026-11-24" }, { usdHkd: "0" }, { issued: day }])
    assert.throws(() => verifiedClose({ ...official, evidence: { ...proof, ...change } }, now));
});

test("无成交时只认唯一常规收盘日线，报价重复或混入其他交易日时保留缺口", async () => {
  for (const duplicate of [true, false]) {
    const [row] = await readMarketCloses([day], new AbortController().signal, now, async args => {
      if (args[0] === "kline") {
        assert.ok(args.includes("intraday") && args.includes("none"));
        return [{ time: "2026-11-24T05:00:00Z", close: duplicate ? "10" : "8" }, { time: "2026-11-25T05:00:00Z", close: "10" }];
      }
      if (args[1] !== "export") return read(args);
      return { ...await read(args), option_trades: [], equity_holdings: [
        { market: "US", equity_type: "ST", currency: "USD", code: "TEST", ledger_quantity: "5", close_price: "10" }] };
    });
    assert.equal(row.evidence?.price?.day, duplicate ? undefined : day);
  }
});

test("延迟、重试、更正和撤回只改变历史读数，首次基线、实时、分类、原件及资金保持独立", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "market-close-"));
  const file = path.join(dir, "dashboard.sqlite");
  const db = new SqliteDashboardDatabase(file);
  const inspect = new DatabaseSync(file, { readOnly: true });
  t.after(async () => { inspect.close(); db.close(); await rm(dir, { recursive: true, force: true }); });
  const ref = connectionReference({ version: 1, mode: "cli", accountId: "fixture", account: { memberId: "12", accountChannel: "test" } });
  const at = "2026-11-25T15:00:00.000Z";
  const result = { credentials: ref, account: { id: "fixture", label: "长桥" }, permissions: [],
    enrollment: { bookId: "us-stocks" as const, fromDay: day },
    snapshot: { total: { currency: "USD", amount: "90" }, syncedAt: at, holdings: [],
      exchangeRates: [{ baseCurrency: "USD", quoteCurrency: "CNY", rate: "7", source: "fixture", observedAt: at },
        { baseCurrency: "USD", quoteCurrency: "HKD", rate: "7.7", source: "fixture", observedAt: at }] } };
  await db.connectLongbridge(result, ref, at);
  const sources = await db.listSources(), id = sources[0].id;
  const before = await db.readBusinessData();
  assert.equal(before.assetSources[0].snapshot.total.amount, "90");
  assert.deepEqual(await db.listLongbridgeDailyAssets(now), []);
  db.configureLongbridgeMarketClose(id, "2026-11-20", true);
  const [{ config, days }] = await db.listLongbridgeDailyAssets(now);
  assert.deepEqual(days, [day]);
  let time = Date.parse(now);
  let outcome: MarketCloseResult | null = { day, session: "regular", gap: "missing" };
  const worker = new LongbridgeDailyAssets(db, dir, { now: () => new Date(time) }, async (_source, _account, requested) => {
    if (!outcome) throw new Error("offline");
    return requested.map(d => d === day ? outcome! : { day: d, session: "holiday" });
  });
  const history = () => db.listImportedSourceHistoryObservations();
  await worker.run();
  assert.equal((await history())[0].marketClose, "pending");
  const state = await db.readInvestmentBooks();
  const scoped = scopeAssetObservations({ observations: await db.listDailyAssetTrendObservations(), sources, manualRecords: [], members: state.members });
  const ledger = async () => analyzeInvestmentBook({ state, sources, manualRecords: [], bookId: "us-stocks", currentDay: "2026-11-26",
    automaticValues: automaticBookValues("us-stocks", state.members, scoped, undefined, state.records, projectSourceHistory(scoped, await history(), "book")) });
  assert.equal(projectTotalAssetTrendObservations(scoped, await history())[0].sources[0].marketClose, "pending");
  assert.match((await ledger()).valuations.find(r => r.day === day)!.basis, /待结算/);
  outcome = official;
  await worker.run();
  assert.equal((await history())[0].marketClose, "pending");
  time += 16 * 60_000;
  await Promise.all([worker.run(), worker.run()]);
  const trend = projectTotalAssetTrendObservations(scoped, await history())[0];
  assert.deepEqual(trend.total, { USD: "100", CNY: "700", HKD: "780" });
  assert.equal(trend.complete, true);
  assert.deepEqual(trend.sources[0].assetClassTotals?.securities.total, trend.sources[0].total);
  assert.equal((await ledger()).valuations.find(r => r.day === day)?.amount, "100");
  const entry = { bookId: "us-stocks" as const, day, currency: "USD" as const, recordedAt: at, note: "", origin: "manual" as const };
  state.records.push({ ...entry, id: "opening", originKey: "opening", amount: "50", kind: "opening" },
    { ...entry, id: "deposit", originKey: "deposit", amount: "10", kind: "deposit" },
    { ...entry, id: "withdrawal", originKey: "withdrawal", amount: "2", kind: "withdrawal" },
    { ...entry, id: "chosen", originKey: "chosen", amount: "98", kind: "valuation" });
  state.historyThroughDay["us-stocks"] = day;
  const point = (await ledger()).points.find(p => p.day === day)!;
  assert.equal(point.netInvestment, "58");
  assert.equal(point.total, "98");
  state.records.at(-1)!.valuationSource = "automatic";
  assert.equal((await ledger()).points.find(p => p.day === day)?.total, "100");
  state.records.at(-1)!.origin = "import";
  delete state.records.at(-1)!.valuationSource;
  assert.equal((await ledger()).points.find(p => p.day === day)?.total, "100");
  assert.equal((await db.readSourceDetail({ sourceId: id })).history[0].total.USD, "100.00");
  const count = () => inspect.prepare("SELECT json_array_length(revisions) AS n FROM longbridge_market_closes WHERE day=?").get(day)?.n;
  time += 7 * 3600_000;
  await worker.run();
  assert.equal(count(), 1);
  time += 7 * 3600_000;
  outcome = null;
  await worker.run();
  assert.equal((await history())[0].total.USD, "100.00");
  time += 6 * 60_000;
  outcome = { ...official, evidence: { ...proof, digest: "b".repeat(64), hkd: "858", cash: "158" } };
  await worker.run();
  assert.equal(count(), 2);
  assert.equal((await history())[0].total.USD, "110.00");
  assert.deepEqual(await db.readBusinessData(), before);
  assert.ok(await db.claimLongbridgeDailyAssets("old", now));
  await assert.rejects(db.saveLongbridgeDailyAssets(config, [{ ...official, day: "2026-11-24" }], now, "old"));
  db.configureLongbridgeMarketClose(id, "", false);
  await assert.rejects(db.saveLongbridgeDailyAssets(config, [official], now, "old"));
  assert.deepEqual(await history(), []);
  assert.deepEqual(await db.readBusinessData(), before);
});
