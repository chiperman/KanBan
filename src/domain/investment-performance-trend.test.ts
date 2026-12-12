import assert from "node:assert/strict";
import test from "node:test";

import {
  calendarTrendRange,
  rangeDays,
  type InvestmentPerformanceIntervalPreset,
} from "@/domain/investment-performance-trend";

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
