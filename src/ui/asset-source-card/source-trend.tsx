"use client";

import { useMemo } from "react";

import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import type { ReportingCurrency } from "@/domain/valuation";
import type { DailyAssetTrendObservation } from "@/server/ports";
import { AssetTrendPanel, type AssetTrendRange } from "@/ui/asset-trend-panel";
import { rangeDays } from "@/domain/investment-performance-trend";
import { formatShanghaiDayLabel } from "@/ui/shanghai-date-time";
import { assetSourceTrendModel } from "./source-trend-model";
import type { AssetSourceView } from "./types";

export function AssetSourceTrend({
  source,
  history,
  reportingCurrency,
  range,
  showSensitiveInfo,
  formatAmount,
}: {
  source: AssetSourceView;
  history: DailyAssetTrendObservation[];
  reportingCurrency: ReportingCurrency;
  range: AssetTrendRange;
  showSensitiveInfo: boolean;
  formatAmount: (value: string) => string;
}) {
  const { currentDay, firstDay, preset, customRange } = range;
  const { id: sourceId, trendHistory } = source;
  const isManual = source.kind === "manual";
  const manualRecords = trendHistory?.records ?? source.manualRecords;
  const trendCurrency = trendHistory?.currency ?? reportingCurrency;
  const { points, notice } = useMemo(() => assetSourceTrendModel({
    history,
    isManual,
    manualRecords: manualRecords ?? [],
    reportingCurrency: trendCurrency,
    sourceId,
    trendDays: rangeDays(preset, currentDay, firstDay, customRange),
  }), [history, isManual, manualRecords, trendCurrency, sourceId, preset, currentDay, firstDay, customRange]);
  return (
    <section
      className="asset-trend source-trend"
      data-testid={`asset-source-trend-${source.id}`}
    >
      <p className="card-label">资产金额趋势{trendCurrency !== reportingCurrency ? `，${trendCurrency}` : ""}</p>
      <AssetTrendPanel
        animateCurrencyChange
        range={range}
        ariaLabel={`${assetSourceDisplayName(source)}来源总额趋势`}
        currency={trendCurrency}
        dateAxisPresentation="compact"
        formatAmount={formatAmount}
        formatDay={formatShanghaiDayLabel}
        isSensitiveHidden={!showSensitiveInfo}
        lineType={isManual ? "stepAfter" : "linear"}
        points={points}
        emptyMessage={firstDay === undefined ? (isManual ? "等待首条记录" : "等待首次同步") : "所选区间无可用趋势"}
        variant="source"
      />
      {showSensitiveInfo && notice ? (
        <p className="trend-note">{notice}</p>
      ) : null}
    </section>
  );
}
