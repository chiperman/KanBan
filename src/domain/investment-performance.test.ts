import assert from "node:assert/strict";
import test from "node:test";

import { analyzeInvestmentBook, createInvestmentBookIntervalAnalyzer, type BookViewState } from "@/domain/investment-books";
import { bookConversion, valueInvestmentCashflow } from "@/domain/investment-performance";

test("资金账本以长桥参考汇率保存三币种可用值，缺失汇率时不伪造折算", () => {
  const valued = valueInvestmentCashflow(
    {
      kind: "external-deposit",
      occurredAt: "2026-08-03T04:00:00.000Z",
      amount: "7200",
      currency: "CNY",
      note: "追加本金",
    },
    [{
      kind: "binance",
      snapshot: {
        exchangeRates: [{
          baseCurrency: "USD",
          quoteCurrency: "CNY",
          rate: "7.3",
          source: "Binance",
          observedAt: "2026-08-03T04:00:00.000Z",
        }],
      },
    }, {
      kind: "longbridge",
      snapshot: {
        exchangeRates: [{
          baseCurrency: "USD",
          quoteCurrency: "CNY",
          rate: "7.2",
          source: "Longbridge",
          observedAt: "2026-08-03T04:01:00.000Z",
        }, {
          baseCurrency: "USD",
          quoteCurrency: "HKD",
          rate: "7.8",
          source: "Longbridge",
          observedAt: "2026-08-03T04:01:00.000Z",
        }],
      },
    }],
  );

  assert.deepEqual(valued.amounts, {
    USD: "1000",
    CNY: "7200",
    HKD: "7800",
  });
  assert.deepEqual(
    valued.exchangeRates.map(({ source, rate }) => ({ source, rate })),
    [
      { source: "Longbridge", rate: "7.2" },
      { source: "Longbridge", rate: "7.8" },
    ],
  );

  const unavailable = valueInvestmentCashflow(
    {
      kind: "external-deposit",
      occurredAt: "2026-08-03T04:00:00.000Z",
      amount: "7200",
      currency: "CNY",
      note: null,
    },
    [],
  );
  assert.deepEqual(unavailable.amounts, {
    USD: null,
    CNY: "7200",
    HKD: null,
  });
});

function performance(hasOpening: boolean) {
  const bookId = "us-stocks";
  const startDay = "2026-08-01";
  const currentDay = "2026-08-05";
  const entries = [
    ["opening", startDay, "10000"],
    ["valuation", startDay, "10000"],
    ["deposit", "2026-08-03", "2000"],
    ["withdrawal", "2026-08-04", "500"],
    ["valuation", currentDay, "16000"],
  ] as const;
  const state: BookViewState = {
    members: [], unassignedLegacyIds: [], historyThroughDay: {},
    records: entries.slice(hasOpening ? 0 : 1).map(([kind, day, amount]) => ({
      id: day + kind, bookId, kind, day, amount, currency: "USD", note: "",
      recordedAt: day + "T00:00:00Z", origin: "manual", originKey: day + kind,
    })),
  };
  const { current, points } = analyzeInvestmentBook({
    state, bookId, currentDay, sources: [], manualRecords: [], automaticValues: [],
  });
  const interval = createInvestmentBookIntervalAnalyzer({ state, bookId, points, startDay });
  return { current, interval };
}

test("账本累计与区间盈亏扣除出入金，收益率按资金发生日加权", () => {
  const { current, interval } = performance(true);
  assert.equal(current?.netInvestment, "11500");
  assert.equal(current?.profit, "4500");
  assert.deepEqual(interval("2026-08-05"), {
    total: "16000", netCashflow: "1500", profit: "4500", returnRatio: "0.413793103448275862",
  });
  assert.deepEqual(interval("2026-08-04"), {
    total: null, netCashflow: "1500", profit: null, returnRatio: null,
  });
});

test("没有初始投入事实时不把全部资产误判为投资盈亏", () => {
  const { current, interval } = performance(false);
  assert.equal(current?.netInvestment, null);
  assert.equal(current?.profit, null);
  assert.deepEqual(interval("2026-08-05"), {
    total: "16000", netCashflow: null, profit: null, returnRatio: null,
  });
});

test("账本期末折算只查所选日，当日按新旧选择正反向报价", () => {
  const today = "2026-08-03";
  const rate = { baseCurrency: "USD", quoteCurrency: "CNY", rate: "7", source: "test", observedAt: "2026-08-01T08:00:00Z" };
  const convert = bookConversion("CNY", { "2026-08-01": [rate], [today]: [rate] }, today, [
    { ...rate, baseCurrency: "CNY", quoteCurrency: "USD", rate: "0.125", observedAt: "2026-08-03T05:00:00Z" },
  ]);
  assert.equal(convert("10", "USD", "2026-08-01"), "70");
  assert.equal(convert("10", "USD", "2026-08-02"), null);
  assert.equal(convert("10", "USD", today), "80");
  assert.equal(convert("10", "HKD", today), null);
});
