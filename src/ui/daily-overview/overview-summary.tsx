import { useMemo, type ReactNode } from "react";
import { AssetGlobalRefreshControl } from "../asset-refresh-controls";

import { assetTotalTransition } from "@/ui/asset-financial-value";
import { TREND_CHART_ANIMATION_DURATION } from "@/ui/asset-trend/shared";

import { type PortfolioObservation } from "@/domain/investment-performance";
import type { ReportingCurrency, TotalValuation } from "@/domain/valuation";
import { type ProfitColorScheme } from "@/ui/profit-color-scheme";
import { formatShanghaiDayLabel, formatShanghaiShortDateTime } from "@/ui/shanghai-date-time";

import type { compareOverviewObservations } from "./model";
import { ChangePercent, MetricValue } from "./presentation";
import type { buildOverviewSources } from "./sources-model";

export function OverviewSummary({
  currency,
  showSensitiveInfo,
  profitColorScheme,
  sourceSummaries,
  dailySummary,
  emptyScope,
  current,
  currentDay,
  currentValuationComplete,
  awaitingUpdate,
  valuation,
  demoMode,
  comparison,
}: {
  currency: ReportingCurrency;
  showSensitiveInfo: boolean;
  profitColorScheme: ProfitColorScheme;
  dailySummary: ReactNode;
  emptyScope: boolean;
  sourceSummaries: ReturnType<typeof buildOverviewSources>["sourceSummaries"];
  current: PortfolioObservation | null;
  currentDay: string;
  currentValuationComplete: boolean;
  awaitingUpdate: boolean;
  valuation: TotalValuation;
  demoMode: boolean;
  comparison: ReturnType<typeof compareOverviewObservations>;
}) {
  const {
    changeEndpoint,
    usesRecordedTodayObservation,
    priorObservation,
    daysSincePriorObservation,
    intervalFallback,
    todayChange,
  } = comparison;
  const valuationNotice = emptyScope ? "暂无计入总资产的账户" : !currentValuationComplete
    ? valuation.missingConversion
      ? `暂无法折算为 ${currency}`
      : `总额数据不完整${valuation.unvaluedCount > 0 ? `，${valuation.unvaluedCount} 项未估值` : ""}`
    : null;
  const sources = useMemo(() => sourceSummaries.map(({ source }) => source), [sourceSummaries]);
  const balances = useMemo(() => new Map(sourceSummaries.map(row => [row.source.id, row])), [sourceSummaries]);

  return (
    <div className="daily-overview__snapshot" aria-labelledby="overview-total-title">
      <div className="daily-overview__snapshot-metrics">
        <article className="daily-overview__balance" id="overview-balance" data-testid="overview-current-total">
          <header className="daily-overview__total-heading">
            <h2 id="overview-total-title" aria-label="总资产">
              总资产
            </h2>
            {demoMode ? <span className="portfolio-sync-time">演示数据</span> :
              <AssetGlobalRefreshControl sources={sources} currentDay={currentDay}
                hideSourceNames={!showSensitiveInfo} overview={{ currency, awaitingUpdate, balances }} />}
            {dailySummary}
          </header>
          <MetricValue useSymbol
            currency={currency}
            transition={assetTotalTransition(currency)}
            hidden={!showSensitiveInfo}
            unavailableLabel={emptyScope ? "—" : undefined}
            value={current?.amount ?? null}
          />
        </article>
        <article className="daily-overview__change">
          <h2>{intervalFallback ? "较上次完整记录变化" : "今日变动"}</h2>
          <MetricValue useSymbol
            currency={currency}
            transition={{ key: currency, durationMs: TREND_CHART_ANIMATION_DURATION }}
            hidden={!showSensitiveInfo}
            profitColorScheme={profitColorScheme}
            signed
            unavailableLabel={awaitingUpdate ? "—" : "暂不可比"}
            value={todayChange}
          />
          {showSensitiveInfo && todayChange !== null && priorObservation &&
            <ChangePercent profitColorScheme={profitColorScheme} change={todayChange} base={priorObservation.amount} />}
          {priorObservation === null || awaitingUpdate ? null : (
            <p>
              {intervalFallback
                ? `较 ${formatShanghaiDayLabel(priorObservation.day)}（${daysSincePriorObservation} 日）`
                : `较 ${formatShanghaiDayLabel(priorObservation.day)}`}
            </p>
          )}
          {todayChange !== null && usesRecordedTodayObservation && changeEndpoint !== null ? (
            <p>截至 {formatShanghaiShortDateTime(changeEndpoint.observedAt)}</p>
          ) : null}
        </article>
      </div>
      {valuationNotice && (
        <p className="daily-overview__valuation-notice" data-testid="overview-confidence">
          {valuationNotice}
        </p>
      )}
    </div>
  );
}
