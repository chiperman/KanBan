import { VibeDisclosure } from "@/ui/vibe/vibe-disclosure";
import { AssetFinancialValue } from "@/ui/asset-financial-value";
import { TREND_CHART_ANIMATION_DURATION } from "@/ui/asset-trend/shared";
import { LongbridgeRealtimeNotice } from "@/ui/longbridge-realtime-notice";

import { decimalToFixed } from "@/domain/decimal";
import { type PortfolioObservation } from "@/domain/investment-performance";
import { hasManualAssetRecord } from "@/domain/manual-asset-records";
import { buildTotalValuation, type ReportingCurrency } from "@/domain/valuation";
import { type ProfitColorScheme } from "@/ui/profit-color-scheme";
import { formatShanghaiDayLabel, formatShanghaiShortDateTime } from "@/ui/shanghai-date-time";
import { VibeLink } from "@/ui/vibe/vibe-button";

import type { LongbridgeRealtimeState } from "@/ui/use-longbridge-realtime";
import type { compareOverviewObservations } from "./model";
import { amount, MetricValue } from "./presentation";
import type { buildOverviewSourceIssues, OverviewSource } from "./sources-model";

function sourceSyncTimeLabel(sources: OverviewSource[]): string {
  const times = sources
    .filter(hasManualAssetRecord)
    .map((source) => Date.parse(source.snapshot.syncedAt));
  if (times.length === 0 || times.some((time) => !Number.isFinite(time))) {
    return "时间未知";
  }
  const earliest = formatShanghaiShortDateTime(new Date(Math.min(...times)));
  const latest = formatShanghaiShortDateTime(new Date(Math.max(...times)));
  return earliest === latest ? earliest : `${earliest} 至 ${latest}`;
}

export function OverviewSummary({
  currency,
  showSensitiveInfo,
  profitColorScheme,
  sources,
  current,
  currentValuationComplete,
  usdValuation,
  remainingChangeIssueSources,
  demoMode,
  realtimeState,
  retry,
  comparison,
}: {
  currency: ReportingCurrency;
  showSensitiveInfo: boolean;
  profitColorScheme: ProfitColorScheme;
  sources: OverviewSource[];
  current: PortfolioObservation | null;
  currentValuationComplete: boolean;
  usdValuation: ReturnType<typeof buildTotalValuation>;
  remainingChangeIssueSources: ReturnType<typeof buildOverviewSourceIssues>;
  demoMode: boolean;
  realtimeState: LongbridgeRealtimeState;
  retry(): void;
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
  const valuationNotice = !currentValuationComplete
    ? current === null && usdValuation.amount !== null && currency !== "USD"
      ? `暂无法折算为 ${currency}`
      : `总额数据不完整${usdValuation.unvaluedCount > 0 ? `，${usdValuation.unvaluedCount} 项未估值` : ""}`
    : null;
  const freshnessNotice = current && !current.complete && (currentValuationComplete || usdValuation.expiredCount > 0)
    ? usdValuation.expiredCount > 0 ? "部分来源沿用上次同步数据" : "总额包含历史数据"
    : null;
  const hasDataDetails = remainingChangeIssueSources.length > 0 || (!currentValuationComplete && !demoMode);
  const reportingRate =
    currency === "USD"
      ? null
      : (usdValuation.exchangeRateObservations.find((rate) => rate.quoteCurrency === currency) ??
        null);

  return (
    <div className="daily-overview__snapshot" aria-labelledby="overview-total-title">
      <div className="daily-overview__snapshot-metrics">
        <article className="daily-overview__balance" data-testid="overview-current-total">
          <header className="daily-overview__total-heading">
            <h2 id="overview-total-title" aria-label="总资产">
              总资产
            </h2>
            <span>资产同步 {sourceSyncTimeLabel(sources)}</span>
          </header>
          <MetricValue
            currency={currency}
            currencyTransitionDurationMs={TREND_CHART_ANIMATION_DURATION}
            hidden={!showSensitiveInfo}
            value={current?.amount ?? null}
          />
          <p
            aria-hidden={reportingRate === null || undefined}
            className="daily-overview__reporting-rate"
            data-testid={reportingRate === null ? undefined : "overview-reporting-rate"}
          >
            {reportingRate === null ? null : (
              <>
                {reportingRate.baseCurrency}/{reportingRate.quoteCurrency}{" "}
                {decimalToFixed(reportingRate.rate, 4)}
                {"，"}
                {formatShanghaiShortDateTime(reportingRate.observedAt)}
              </>
            )}
          </p>
        </article>
        <article className="daily-overview__change">
          <h2>{intervalFallback ? "较上次完整记录变化" : "今日资产变化"}</h2>
          <MetricValue
            currency={currency}
            currencyTransitionDurationMs={TREND_CHART_ANIMATION_DURATION}
            hidden={!showSensitiveInfo}
            profitColorScheme={profitColorScheme}
            signed
            unavailableLabel="暂不可比"
            value={todayChange}
          />
          {priorObservation === null ? null : (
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
      {valuationNotice || freshnessNotice ? (
        <p className="daily-overview__valuation-notice" data-testid="overview-confidence">
          {[valuationNotice, freshnessNotice].filter(Boolean).join("，")}
        </p>
      ) : null}
      {hasDataDetails ? (
        <VibeDisclosure className="daily-overview__confidence" summary="查看数据明细">
          <div className="daily-overview__confidence-details">
            {remainingChangeIssueSources.length > 0 ? (
              <div className="daily-overview__change-issues" data-testid="overview-data-issues">
                {!showSensitiveInfo ? (
                  <span>已隐藏 {remainingChangeIssueSources.length} 个来源。</span>
                ) : (
                  <ul>
                    {remainingChangeIssueSources.map((source) => (
                      <li data-tone={source.tone} key={source.id}>
                        <span>
                          <strong>{source.label}</strong>
                          <small>{source.status}</small>
                        </span>
                        <b>
                          {source.amount === null ? (
                            "无法折算"
                          ) : (
                            <AssetFinancialValue unit={currency}>
                              {amount(source.amount)}
                            </AssetFinancialValue>
                          )}
                        </b>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : null}
            {!demoMode ? (
              <VibeLink href="/settings?view=data#source-checks-title" variant="text">
                检查资产来源
              </VibeLink>
            ) : null}
          </div>
        </VibeDisclosure>
      ) : null}
      <LongbridgeRealtimeNotice
        state={realtimeState}
        retry={retry}
        sourceId={
          sources.find(
            (source) => source.kind === "longbridge" && source.lifecycle !== "disconnected",
          )?.id
        }
      />
    </div>
  );
}
