"use client";

import { useMemo } from "react";

import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import type { ReportingCurrency } from "@/domain/valuation";
import { AssetTrendPanel, type AssetTrendRange } from "@/ui/asset-trend-panel";
import { rangeDays } from "@/domain/investment-performance-trend";
import { formatShanghaiDayLabel } from "@/ui/shanghai-date-time";
import type { SourceTrendEntry } from "@/domain/daily-trend-observations";
import { assetSourceTrendModel, indexSourceTrend } from "./source-trend-model";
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
  history: SourceTrendEntry[];
  reportingCurrency: ReportingCurrency;
  range: AssetTrendRange;
  showSensitiveInfo: boolean;
  formatAmount: (value: string) => string;
}) {
  const { currentDay, firstDay, preset, customRange } = range;
  const { trendHistory, manualRecords } = source;
  const isManual = source.kind === "manual";
  const trendCurrency = trendHistory?.currency ?? reportingCurrency;
  const index = useMemo(() => indexSourceTrend(history, isManual ? manualRecords ?? [] : null, trendHistory),
    [history, isManual, manualRecords, trendHistory]);
  const { points, notice, emptyMessage } = useMemo(() => assetSourceTrendModel(
    index, trendCurrency, rangeDays(preset, currentDay, firstDay, customRange),
  ), [index, trendCurrency, preset, currentDay, firstDay, customRange]);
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
        emptyMessage={emptyMessage ?? (firstDay ? "所选区间无可用趋势" : isManual ? "等待首条记录" : "等待首次同步")}
        variant="source"
      />
      {showSensitiveInfo && notice ? (
        <p className="trend-note">{notice}</p>
      ) : null}
    </section>
  );
}
