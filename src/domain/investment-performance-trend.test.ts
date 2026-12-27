import assert from "node:assert/strict";
import test from "node:test";

import {
  calendarTrendRange,
  investmentTrendValues,
  rangeDays,
  type InvestmentPerformanceIntervalPreset,
} from "@/domain/investment-performance-trend";
import { analyzeInvestmentBook, INVESTMENT_BOOKS, type BookViewState } from "./investment-books";
import { calendarPeriod, indexInvestmentBook, readInvestmentPeriod } from "./investment-periods";

test("全部账本中只有一本开始时，缺汇率的累计收益和摘要使用同一原币", () => {
  const days = ["2026-12-24", "2026-12-25", "2026-12-26"];
  const state: BookViewState = {
    members: [], historyThroughDay: {}, unassignedLegacyIds: [],
    records: ["100", "100", "110", "120"].map((amount, index) => ({
      id: String(index), originKey: String(index), bookId: "a-shares", day: days[Math.max(0, index - 1)],
      kind: index === 0 ? "opening" : "valuation", amount, currency: "CNY",
      note: "", recordedAt: "2026-12-26T09:00:00Z", origin: "manual",
    })),
  };
  const indexes = INVESTMENT_BOOKS.map(book => indexInvestmentBook(analyzeInvestmentBook({
    state, bookId: book.id, sources: [], manualRecords: [], automaticValues: [], currentDay: days[2],
  }), false));
  for (const selected of [indexes, indexes.filter(index => index.ledger.book.id === "a-shares")]) {
    const series = days.map(end => readInvestmentPeriod(selected, {
      start: days[0], end, includeStart: true,
    }, "USD", () => null));
    assert.equal(series[2].currency, "CNY");
    assert.equal(series[2].profit, "20");
    assert.deepEqual(investmentTrendValues(series, "profit", "USD"), { currency: "CNY", amounts: ["0", "10", "20"] });
    assert.deepEqual(investmentTrendValues(series, "return", "USD"), { currency: "%", amounts: ["0", "10", "20"] });
  }
});

test("累计收益不混画币种，不为缺汇率或缺估值的起点补零，年度首日保留实际盈亏", () => {
  const start = "2026-01-01";
  const first = { period: { start, end: start, includeStart: false }, currency: "USD" as const,
    total: "100", profit: null, returnRatio: null };
  const later = { ...first, period: { ...first.period, end: "2026-01-02" }, profit: "10", returnRatio: "0.1" };
  const converted = { ...later, period: { ...first.period, end: "2026-01-03" }, currency: "HKD" as const, profit: "150" };
  assert.deepEqual(investmentTrendValues([first, later, converted], "profit", "HKD"),
    { currency: "HKD", amounts: [null, null, "150"] });
  assert.deepEqual(investmentTrendValues([first, later], "profit", "HKD").amounts, ["0", "10"]);
  assert.deepEqual(investmentTrendValues([{ ...first, total: null }, later], "profit", "HKD").amounts, [null, "10"]);
  assert.deepEqual(investmentTrendValues([first], "profit", "HKD").amounts, [null]);
  assert.deepEqual(investmentTrendValues([{ ...later, period: calendarPeriod(start, start) }], "profit", "HKD"),
    { currency: "USD", amounts: ["10"] });
});

test("收益分析预设区间按连续上海自然日跨月末和闰年计算", () => {
  type Preset = Exclude<InvestmentPerformanceIntervalPreset, "custom">;
  const expectations: Record<Preset, {
    firstDay: string;
    length: number;
  }> = {
    "7d": { firstDay: "2024-03-25", length: 7 },
    "month-to-date": { firstDay: "2024-03-01", length: 31 },
    "1m": { firstDay: "2024-02-29", length: 32 },
    "6m": { firstDay: "2023-09-30", length: 184 },
    "year-to-date": { firstDay: "2024-01-01", length: 91 },
    "1y": { firstDay: "2023-03-31", length: 367 },
    all: { firstDay: "2024-02-28", length: 33 },
  };

  for (const [preset, expected] of Object.entries(expectations) as Array<
    [Preset, typeof expectations[Preset]]
  >) {
    const days = rangeDays(preset, "2024-03-31", "2024-02-28");
    assert.equal(days[0], expected.firstDay, preset);
    assert.equal(days.at(-1), "2024-03-31", preset);
    assert.equal(days.length, expected.length, preset);
  }
  assert.deepEqual(calendarTrendRange("previous-month", "2024-03-31"), {
    startDay: "2024-02-01", endDay: "2024-02-29",
  });
  assert.deepEqual(calendarTrendRange("previous-year", "2025-01-01"), {
    startDay: "2024-01-01", endDay: "2024-12-31",
  });
});

test("收益分析自定义区间按所选连续上海自然日投影", () => {
  const days = rangeDays("custom", "2024-03-31", undefined, {
    startDay: "2024-03-02", endDay: "2024-03-04",
  });
  assert.deepEqual(days, ["2024-03-02", "2024-03-03", "2024-03-04"]);
});

test("共享趋势区间保留跨月七日、完整历史与空记录边界", () => {
  assert.deepEqual(rangeDays("7d", "2024-03-02", undefined), [
    "2024-02-25", "2024-02-26", "2024-02-27", "2024-02-28",
    "2024-02-29", "2024-03-01", "2024-03-02",
  ]);
  assert.deepEqual(rangeDays("all", "2024-03-02", undefined), []);
  assert.deepEqual(rangeDays("all", "2024-03-02", "2024-03-02"), ["2024-03-02"]);
  assert.deepEqual(rangeDays("custom", "2024-03-02", undefined, {
    startDay: "2024-03-01", endDay: "2024-03-01",
  }), ["2024-03-01"]);
  for (const customRange of [null, { startDay: "2024-03-02", endDay: "2024-03-01" }, { startDay: "2024-03-02", endDay: "2024-03-03" }]) {
    assert.deepEqual(rangeDays("custom", "2024-03-02", undefined, customRange), []);
  }
});
