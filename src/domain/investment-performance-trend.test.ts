import assert from "node:assert/strict";
import test from "node:test";

import {
  rangeDays,
  projectAssetSourceHistoryTrend,
  projectInvestmentPerformanceTrend,
  type InvestmentPerformanceIntervalPreset,
} from "@/domain/investment-performance-trend";
import type {
  DailyAssetClassTotal,
  DailyAssetTrendObservation,
  ImportedAssetSourceHistoryObservation,
} from "@/server/ports";

const COMPLETE = "complete" as const;

function classTotal(amount: string): DailyAssetClassTotal {
  return {
    complete: true,
    status: COMPLETE,
    total: { USD: amount, CNY: null, HKD: null },
  };
}

function observation(input: {
  amount: string | null;
  day: string;
  status?: "complete" | "incomplete" | "expired";
  withClassTotals?: boolean;
}): DailyAssetTrendObservation {
  const status = input.status ?? COMPLETE;
  return {
    capturedAt: `${input.day}T04:00:00.000Z`,
    complete: status === COMPLETE,
    day: input.day,
    status,
    total: { USD: input.amount, CNY: null, HKD: null },
    sources: [{
      capturedAt: `${input.day}T04:00:00.000Z`,
      complete: status === COMPLETE,
      kind: "longbridge",
      label: "证券账户",
      sourceId: "securities",
      status,
      total: { USD: input.amount, CNY: null, HKD: null },
      ...(input.withClassTotals === false
        ? {}
        : {
            assetClassTotals: {
              crypto: classTotal("0"),
              securities: input.amount === null
                ? {
                    complete: false,
                    status: "incomplete" as const,
                    total: { USD: null, CNY: null, HKD: null },
                  }
                : classTotal(input.amount),
            },
          }),
    }],
  };
}

function importedObservation(input: {
  amount: string | null;
  day: string;
  sourceId?: string;
}): ImportedAssetSourceHistoryObservation {
  return {
    capturedAt: `${input.day}T12:00:00.000Z`,
    complete: true,
    day: input.day,
    kind: "longbridge",
    label: "外部证券账户",
    sourceId: input.sourceId ?? "source-a",
    status: COMPLETE,
    total: { USD: input.amount, CNY: null, HKD: null },
  };
}

function project(
  preset: InvestmentPerformanceIntervalPreset,
  trendObservations: DailyAssetTrendObservation[],
  assetScope: "portfolio" | "securities" | "crypto" = "portfolio",
  customRange?: { startDay: string; endDay: string },
) {
  return projectInvestmentPerformanceTrend({
    assetScope,
    currency: "USD",
    customRange,
    currentDay: "2024-03-31",
    preset,
    trendObservations,
  });
}

test("来源趋势投影只使用该来源的实际完整观测作为比较端点", () => {
  const result = projectAssetSourceHistoryTrend({
    importedSourceHistoryObservations: [],
    currency: "USD",
    currentDay: "2024-03-04",
    customRange: { startDay: "2024-03-01", endDay: "2024-03-04" },
    preset: "custom",
    sourceId: "source-a",
    trendObservations: [
      observation({ amount: "100", day: "2024-03-01" }),
      {
        ...observation({ amount: "999", day: "2024-03-02" }),
        sources: [{
          ...observation({ amount: "999", day: "2024-03-02" }).sources[0]!,
          sourceId: "source-b",
        }],
      },
      observation({ amount: "120", day: "2024-03-03", status: "expired" }),
      observation({ amount: "140", day: "2024-03-04" }),
    ].map((item) => ({
      ...item,
      sources: item.sources.map((source) =>
        source.sourceId === "securities" ? { ...source, sourceId: "source-a" } : source
      ),
    })),
  });

  assert.deepEqual(result.points, [
    {
      amount: "100",
      day: "2024-03-01",
      observed: true,
      observedAt: "2024-03-01T04:00:00.000Z",
      status: COMPLETE,
    },
    {
      amount: null,
      day: "2024-03-02",
      observed: false,
      observedAt: null,
      status: "incomplete",
    },
    {
      amount: "120",
      day: "2024-03-03",
      observed: true,
      observedAt: "2024-03-03T04:00:00.000Z",
      status: "expired",
    },
    {
      amount: "140",
      day: "2024-03-04",
      observed: true,
      observedAt: "2024-03-04T04:00:00.000Z",
      status: COMPLETE,
    },
  ]);
  assert.equal(result.missingCount, 1);
  assert.equal(result.incompleteCount, 1);
  assert.equal(result.startDay, "2024-03-01");
  assert.equal(result.endDay, "2024-03-04");
  assert.equal(result.intervalAssetChange, "40");
});

test("外部补录来源历史保留按日缺口，且不需要组合趋势观测", () => {
  const result = projectAssetSourceHistoryTrend({
    currency: "USD",
    currentDay: "2024-03-04",
    importedSourceHistoryObservations: [
      importedObservation({ amount: "100", day: "2024-03-01" }),
      importedObservation({ amount: "130", day: "2024-03-04" }),
    ],
    preset: "all",
    sourceId: "source-a",
    trendObservations: [],
  });

  assert.deepEqual(result.points, [
    {
      amount: "100",
      day: "2024-03-01",
      observed: true,
      observedAt: "2024-03-01T12:00:00.000Z",
      status: COMPLETE,
    },
    {
      amount: null,
      day: "2024-03-02",
      observed: false,
      observedAt: null,
      status: "incomplete",
    },
    {
      amount: null,
      day: "2024-03-03",
      observed: false,
      observedAt: null,
      status: "incomplete",
    },
    {
      amount: "130",
      day: "2024-03-04",
      observed: true,
      observedAt: "2024-03-04T12:00:00.000Z",
      status: COMPLETE,
    },
  ]);
  assert.equal(result.missingCount, 2);
  assert.equal(result.intervalAssetChange, "30");
});

test("同日系统来源趋势优先于外部补录值", () => {
  const trend = observation({ amount: "140", day: "2024-03-04" });
  const result = projectAssetSourceHistoryTrend({
    currency: "USD",
    currentDay: "2024-03-04",
    importedSourceHistoryObservations: [
      importedObservation({ amount: "100", day: "2024-03-01" }),
      importedObservation({ amount: "999", day: "2024-03-04" }),
    ],
    preset: "all",
    sourceId: "source-a",
    trendObservations: [{
      ...trend,
      sources: trend.sources.map((source) => ({ ...source, sourceId: "source-a" })),
    }],
  });

  assert.equal(result.points.at(-1)?.amount, "140");
  assert.equal(result.points.at(-1)?.observedAt, "2024-03-04T04:00:00.000Z");
});

test("收益分析预设区间按连续上海自然日跨月末和闰年计算", () => {
  const observations = [observation({
    amount: "100",
    day: "2024-02-28",
  })];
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
    const result = project(preset, observations);
    assert.equal(result.days[0], expected.firstDay, preset);
    assert.equal(result.days.at(-1), "2024-03-31", preset);
    assert.equal(result.days.length, expected.length, preset);
  }
});

test("收益分析自定义区间按所选连续上海自然日投影", () => {
  const result = project(
    "custom",
    [
      observation({ amount: "100", day: "2024-03-02" }),
      observation({ amount: "130", day: "2024-03-04" }),
    ],
    "portfolio",
    { startDay: "2024-03-02", endDay: "2024-03-04" },
  );

  assert.deepEqual(
    result.days,
    ["2024-03-02", "2024-03-03", "2024-03-04"],
  );
  assert.equal(result.missingCount, 1);
  assert.equal(result.startDay, "2024-03-02");
  assert.equal(result.endDay, "2024-03-04");
  assert.equal(result.intervalAssetChange, "30");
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

test("趋势投影保留缺失上海自然日为空值，并在区间内选择完整端点", () => {
  const result = project("month-to-date", [
    observation({ amount: "100", day: "2024-03-01" }),
    observation({ amount: "130", day: "2024-03-04" }),
  ]);

  assert.deepEqual(
    result.points.slice(0, 4).map(({ amount, day, observed, observedAt, status }) => ({
      amount,
      day,
      observed,
      observedAt,
      status,
    })),
    [
      { amount: "100", day: "2024-03-01", observed: true, observedAt: "2024-03-01T04:00:00.000Z", status: COMPLETE },
      { amount: null, day: "2024-03-02", observed: false, observedAt: null, status: "incomplete" },
      { amount: null, day: "2024-03-03", observed: false, observedAt: null, status: "incomplete" },
      { amount: "130", day: "2024-03-04", observed: true, observedAt: "2024-03-04T04:00:00.000Z", status: COMPLETE },
    ],
  );
  assert.equal(result.missingCount, 29);
  assert.equal(result.startDay, "2024-03-01");
  assert.equal(result.endDay, "2024-03-04");
  assert.equal(result.intervalAssetChange, "30");
});

test("旧分类趋势没有分类总额时保留为缺失，不伪造分类端点", () => {
  const result = project(
    "all",
    [observation({
      amount: "100",
      day: "2024-03-01",
      withClassTotals: false,
    })],
    "securities",
  );

  assert.deepEqual(result.points[0], {
    amount: null,
    day: "2024-03-01",
    observed: false,
    observedAt: null,
    status: "incomplete",
  });
  assert.equal(result.missingCount, 31);
  assert.equal(result.start, null);
  assert.equal(result.end, null);
  assert.equal(result.intervalAssetChange, null);
});

test("过期和不完整端点不参与区间资产变动，区间内完整观测仍可作为端点", () => {
  const result = project("month-to-date", [
    observation({ amount: "100", day: "2024-03-01", status: "expired" }),
    observation({ amount: "120", day: "2024-03-02" }),
    observation({ amount: "150", day: "2024-03-03" }),
    observation({ amount: "200", day: "2024-03-04", status: "incomplete" }),
  ]);

  assert.equal(result.startDay, "2024-03-02");
  assert.equal(result.start?.amount, "120");
  assert.equal(result.endDay, "2024-03-03");
  assert.equal(result.end?.amount, "150");
  assert.equal(result.intervalAssetChange, "30");
  assert.equal(result.incompleteCount, 2);
});

test("分类趋势只产生分类资产变动，不分摊组合资金账本或生成分类收益", () => {
  const result = project(
    "all",
    [
      observation({ amount: "100", day: "2024-03-01" }),
      observation({ amount: "120", day: "2024-03-02" }),
    ],
    "securities",
  );

  assert.equal(result.intervalAssetChange, "20");
  assert.equal("netExternalCashflow" in result, false);
  assert.equal("investmentProfit" in result, false);
  assert.equal("investmentProfitRatio" in result, false);
});
