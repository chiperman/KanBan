"use client";

import { useSearchParams } from "next/navigation";
import { readRange, rangeParams } from "./portfolio-navigation";
import { use, useContext, useMemo } from "react";
import { PortfolioDetails } from "./portfolio-details";
import { availableSnapshots, changeBreakdown, explainChange, type SnapshotHistory } from "./daily-overview/snapshots";
import { SnapshotBreakdown, ChangeInsight } from "./daily-overview/snapshot-view";

import { hasManualAssetRecord } from "@/domain/manual-asset-records";
import { buildTotalValuation, longbridgeReferenceRates } from "@/domain/valuation";
import { HeaderCurrency, PortfolioActions } from "@/ui/assets-header";
import { AssetTrendPanel, useAssetTrendRange } from "@/ui/asset-trend-panel";
import { type ProfitColorScheme } from "@/ui/profit-color-scheme";
import { VibeLink } from "@/ui/vibe/vibe-button";
import { useWorkbenchDisplayPreferences } from "@/ui/workbench-display-preferences";
import { WorkbenchPageHeader } from "@/ui/workbench-page-header";

import {
  buildOverviewTotal,
  buildOverviewTrend,
  compareOverviewObservations,
  type OverviewTrend,
} from "./daily-overview/model";
import { BalanceReview } from "./balance-review";
import type { ManualAssetRecord } from "@/domain/manual-asset-records";
import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import { PortfolioDistribution } from "./portfolio-distribution";
import { OverviewSummary } from "./daily-overview/overview-summary";
import { dateSpan, useTrendSelection } from "./asset-trend/selection";
import { amount, ChangePercent, MetricValue } from "./daily-overview/presentation";
import {
  buildOverviewSources,
  type OverviewSource,
} from "./daily-overview/sources-model";

export function DailyOverviewWorkspace({
  snapshots: recent,
  review,
  currentDay,
  currentObservedAt,
  demoMode = false,
  profitColorScheme,
  sources,
  history,
}: {
  snapshots: SnapshotHistory;
  review?: ManualAssetRecord;
  currentDay: string;
  currentObservedAt: string;
  demoMode?: boolean;
  profitColorScheme: ProfitColorScheme;
  sources: OverviewSource[];
  history: OverviewTrend;
}) {
  const params = useSearchParams();
  const inHeader = useContext(HeaderCurrency);
  const { currency, showSensitiveInfo } = useWorkbenchDisplayPreferences();

  const recordedSources = useMemo(() => sources.filter(hasManualAssetRecord), [sources]);
  const valuation = useMemo(
    () => buildTotalValuation(recordedSources, currency, "source"),
    [currency, recordedSources],
  );
  const longbridgeRates = useMemo(
    () => longbridgeReferenceRates(recordedSources),
    [recordedSources],
  );
  const current = useMemo(
    () => buildOverviewTotal({ currentObservedAt, recordedSources, valuation }),
    [currentObservedAt, recordedSources, valuation],
  );
  const currentValuationComplete = current !== null && !valuation.incomplete;
  const comparison = useMemo(
    () =>
      compareOverviewObservations({
        currency,
        currentDay,
        current,
        history,
        recordedSources,
      }),
    [currency, currentDay, current, history, recordedSources],
  );
  const requested = useAssetTrendRange(readRange(params, currentDay));
  const needsHistory = !!recent.since &&
    (requested.preset === "all" || !!requested.customRange && requested.customRange.startDay < recent.since);
  const details = needsHistory ? use(PortfolioDetails) : null;
  const snapshots = details?.history ?? recent;
  const pending = needsHistory && !!snapshots.since;
  const trendRange = pending ? { ...requested, preset: "1m" as const, customRange: null } : requested;
  const trend = useMemo(
    () => buildOverviewTrend({
      currency, current, currentDay, currentValuationComplete,
      history, trendRange,
    }),
    [currency, current, currentDay, currentValuationComplete,
      history, trendRange.preset, trendRange.customRange],
  );
  const { sourceSummaries } = useMemo(
    () =>
      buildOverviewSources({
        currentDay,
        currency,
        longbridgeRates,
        priorObservation: comparison.priorObservation,
        recordedSources,
      }),
    [currentDay, currency, longbridgeRates, comparison.priorObservation, recordedSources],
  );
  const reviewSource = recordedSources.find(source => source.id === review?.sourceId);
  const overviewEmpty = !demoMode && recordedSources.length === 0;
  const available = useMemo(() => availableSnapshots(snapshots, currency), [snapshots, currency]);
  const lastDay = trend.points.at(-1)?.day;
  const visible = lastDay ? available.filter(row => row.day >= trend.points[0].day && row.day <= lastDay) : [];
  const selection = useTrendSelection(visible.map(row => row.day), {
    ...trendRange, currentDay, firstDay: trend.firstDay, scope: currency,
  }, "1m", params.get("day") ? { day: params.get("day")!, from: params.get("since") ?? undefined } : undefined);
  const { dragRange, selectedDay } = selection;
  const custom = dragRange || selectedDay ? null : trendRange.customRange;
  const historical = Boolean(dragRange || selectedDay || custom);
  const snapshotDay = selectedDay ?? custom?.endDay;
  const selected = visible.find(row => row.day === snapshotDay);
  // 参考快照只用于展示当时的余额和分布，不进入区间比较或归因。
  const rangeEnd = dragRange?.endDay ?? custom?.endDay;
  const reference = !selected && rangeEnd ? available.findLast(row => row.day <= rangeEnd) : undefined;
  const displayed = selected ?? reference;
  const endpoint = useMemo(() => historical ? selected : current?.complete ? {
    day: currentDay, amount: current.amount, groups: valuation.groups, rates: valuation.exchangeRateObservations,
  } : available.find(row => row.day === currentDay), [historical, selected, current, currentDay, valuation, available]);
  const from = selection.from ?? custom?.startDay;
  const single = selectedDay && !dragRange;
  const start = endpoint && (!historical ? visible.find(row => row.day < endpoint.day)
    : single ? available.findLast(row => row.day < endpoint.day)
    : visible.find(row => row.day === from && from < endpoint.day));
  const explanation = useMemo(() => showSensitiveInfo && start && endpoint
    ? explainChange(snapshots, start, endpoint, currency) : null, [showSensitiveInfo, start, endpoint, snapshots, currency]);
  const distributionChange = historical || current?.complete ? explanation : null;
  const interval = showSensitiveInfo ? explanation : start && endpoint ? changeBreakdown(start, endpoint) : null;

  const back = rangeParams(trendRange);
  const returnDay = dragRange?.endDay ?? selectedDay;
  if (returnDay) back.set("day", returnDay);
  if (dragRange) back.set("since", dragRange.startDay);
  const readout = selection.dragLabel ?? (custom ? dateSpan(custom.startDay, custom.endDay) : selectedDay);
  const periodLabel = single ? "较上次完整记录变化" : "区间变动";
  const insight = { start, end: endpoint, result: explanation, currency };
  const awaitingUpdate = !historical && currentValuationComplete && !current.complete && !endpoint;
  return (
    <div className="daily-overview" data-portfolio="" data-testid="portfolio-overview-workspace">
      {inHeader ? <h1 className="portfolio-page-title">总览</h1> : (
        <WorkbenchPageHeader actionsLabel="总览快捷操作" title="总览" actions={<PortfolioActions />} />
      )}

      {/* 未接入来源时只显示接入入口，避免重复的缺数据分区。 */}
      {overviewEmpty ? (
        <section
          aria-labelledby="overview-getting-started-title"
          className="daily-overview__getting-started"
        >
          <h2 id="overview-getting-started-title">还没有账户</h2>
          <div className="daily-overview__getting-started-actions">
            <VibeLink href="/asset-sources/new" variant="primary">
              添加账户
            </VibeLink>
            <VibeLink href="/?mode=demo" variant="text">
              先看演示模式
            </VibeLink>
          </div>
        </section>
      ) : null}

      {overviewEmpty ? null : (
        <div className="daily-overview__hero">
          <section className="daily-overview__main" aria-label="资产概况">
            <div className="snapshot-header">
              {historical ? <div className="daily-overview__balance">
                <h2>{reference ? "参考资产" : from ? "期末资产" : "历史资产快照"}{displayed && " · " + displayed.day}</h2>
                <MetricValue useSymbol currency={currency} hidden={!showSensitiveInfo} value={displayed?.amount ?? null}
                  unavailableLabel="暂无完整快照" />
              </div> : <OverviewSummary
              currentDay={currentDay}
              currency={currency}
              showSensitiveInfo={showSensitiveInfo}
              profitColorScheme={profitColorScheme}
              sourceSummaries={sourceSummaries}
              current={current}
              currentValuationComplete={currentValuationComplete}
              awaitingUpdate={awaitingUpdate}
              valuation={valuation}
              comparison={comparison}
              demoMode={demoMode}
            />}
              <article className="snapshot-interval">
                <h2>{showSensitiveInfo && !awaitingUpdate ? <ChangeInsight label={periodLabel} {...insight} /> : periodLabel}</h2>
                <MetricValue useSymbol signed currency={currency} hidden={!showSensitiveInfo}
                  profitColorScheme={profitColorScheme} value={interval?.change ?? null} unavailableLabel={awaitingUpdate ? "—" : "暂不可比"} />
                {interval && start && endpoint && <>
                  {showSensitiveInfo && <ChangePercent profitColorScheme={profitColorScheme} change={interval.change} base={start.amount} />}
                  <small>{!historical && start.day !== trend.points[0]?.day && "可比记录 "}
                    {dateSpan(start.day, endpoint.day)}</small>
                </>}
              </article>
              {from && <article className="snapshot-interval">
                <h2>起点资产 · {from}</h2>
                <MetricValue useSymbol currency={currency} hidden={!showSensitiveInfo}
                  value={visible.find(row => row.day === from)?.amount ?? null} unavailableLabel="当日没有完整快照" />
              </article>}
              {selection.controls}
            </div>
            <section className="daily-overview__trend" data-testid="overview-trend">
              <AssetTrendPanel
                {...selection.chart}
                selectionSummary={pending ? details?.historyStatus : readout && <span className="trend-readout">
                  {readout}
                  {displayed && rangeEnd && displayed.day !== rangeEnd && " · " + displayed.day + (reference ? " 参考快照" : " 快照")}
                  {showSensitiveInfo && displayed && " · " + amount(displayed.amount) + " " + currency}
                </span>}
                expandedDetails={endpoint && showSensitiveInfo && <SnapshotBreakdown {...insight} />}
                animateCurrencyChange
                title="资产走势"
                ariaLabel="总资产趋势"
                chartHeight={380}
                showLineGlow={false}
                currency={currency}
                valueAxisSide="right"
                formatAmount={amount}
                isSensitiveHidden={!showSensitiveInfo}
                points={trend.points}
                emptyMessage={trend.emptyMessage}
              />
            </section>
          </section>

          <div className="portfolio-source-summary">
            {(!historical || displayed) && <PortfolioDistribution
              from={"/?" + back} initialOthers={params.get("others") === "1"}
              historicalDay={displayed?.day} profitColorScheme={profitColorScheme}
              currency={currency} endDay={rangeEnd ?? endpoint?.day ?? currentDay}
              explanation={distributionChange} changeLabel={single ? "较上次" : "区间变动"}
              valuation={displayed ? { ...valuation, amount: displayed.amount, groups: displayed.groups, incomplete: false, missingConversion: false } : valuation} sources={recordedSources} visible={showSensitiveInfo} demo={demoMode} />}
            {historical && !displayed && <section className="portfolio-distribution" id="distribution">
              <h2>资产分布</h2>
              <p>{available.length ? "首条完整快照在 " + available[0].day + "，请将结束日期移到该日或之后。" : "当前币种暂无完整快照"}</p>
            </section>}
          </div>
          {showSensitiveInfo && !historical && review && reviewSource &&
            <BalanceReview record={review} name={assetSourceDisplayName(reviewSource)} link />}
        </div>
      )}
    </div>
  );
}
