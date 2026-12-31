"use client";

import { useSearchParams } from "next/navigation";
import { readRange, rangeParams } from "./portfolio-navigation";
import { use, useMemo } from "react";
import { PortfolioDetails } from "./portfolio-details";
import { availableSnapshots, changeBreakdown, explainChange, type SnapshotHistory } from "@/domain/portfolio-snapshots";
import { SnapshotBreakdown, ChangeInsight } from "./daily-overview/snapshot-view";

import { hasManualAssetRecord } from "@/domain/manual-asset-records";
import { currentPortfolio } from "@/domain/current-portfolio";
import { useTzzbConnection } from "./tzzb-connection";
import { longbridgeReferenceRates } from "@/domain/valuation";
import { ReportingCurrencySelect } from "@/ui/assets-header";
import { AssetTrendPanel, useAssetTrendRange } from "@/ui/asset-trend-panel";
import { type ProfitColorScheme } from "@/ui/profit-color-scheme";
import { VibeLink } from "@/ui/vibe/vibe-button";
import { useWorkbenchDisplayPreferences } from "@/ui/workbench-display-preferences";
import { WorkbenchPageHeader } from "@/ui/workbench-page-header";

import {
  buildOverviewTotal,
  prepareOverviewRange,
  compareOverviewObservations,
} from "./daily-overview/model";
import type { OverviewTrend } from "@/domain/overview-history";
import { BalanceReview } from "./balance-review";
import type { ManualAssetRecord } from "@/domain/manual-asset-records";
import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import { PortfolioDistribution } from "./portfolio-distribution";
import { TzzbOverview } from "./tzzb-overview";
import { DailySummary } from "./daily-overview/daily-summary";
import { OverviewSummary } from "./daily-overview/overview-summary";
import { dateSpan, useTrendSelection } from "./asset-trend/selection";
import { amount, ChangePercent, MetricValue } from "./daily-overview/presentation";
import {
  buildOverviewSources,
  type OverviewSource,
} from "./daily-overview/sources-model";

export function DailyOverviewWorkspace({
  snapshots: recent,
  opening,
  review,
  currentDay,
  currentObservedAt,
  demoMode = false,
  profitColorScheme,
  sources,
  history,
}: {
  snapshots: SnapshotHistory;
  opening?: Pick<import("@/domain/asset-history").DailyAssetBaseline, "capturedAt" | "total">;
  review?: ManualAssetRecord;
  currentDay: string;
  currentObservedAt: string;
  demoMode?: boolean;
  profitColorScheme: ProfitColorScheme;
  sources: OverviewSource[];
  history: OverviewTrend;
}) {
  const params = useSearchParams();
  const { currency, showSensitiveInfo } = useWorkbenchDisplayPreferences();

  const connection = useTzzbConnection();
  const status = !demoMode && connection.state.phase === "connected" ? connection.state.status : null;
  const regular = useMemo(() => sources.filter(hasManualAssetRecord), [sources]);
  const scope = useMemo(() => currentPortfolio(regular, status, currentDay, showSensitiveInfo),
    [regular, status, currentDay, showSensitiveInfo]);
  const recordedSources = scope.accounts;
  const valuation = useMemo(() => scope.value(currency), [scope, currency]);
  const longbridgeRates = useMemo(
    () => longbridgeReferenceRates(regular),
    [regular],
  );
  const current = useMemo(
    () => buildOverviewTotal({ currentObservedAt, recordedSources, valuation }),
    [currentObservedAt, recordedSources, valuation],
  );
  const currentValuationComplete = current !== null && !valuation.incomplete;
  const scopeChanged = scope.unavailable.size > 0 || recordedSources.length !== regular.length ||
    recordedSources.some(source => source.kind === "plugin:tzzb");
  const comparison = useMemo(
    () =>
      compareOverviewObservations({
        currency,
        currentDay,
        current,
        history,
        recordedSources,
        allowRecordedToday: !scopeChanged,
      }),
    [currency, currentDay, current, history, recordedSources, scopeChanged],
  );
  const requested = useAssetTrendRange(readRange(params, currentDay));
  const needsHistory = !!recent.since &&
    (requested.preset === "all" || !!requested.customRange && requested.customRange.startDay < recent.since);
  const details = needsHistory ? use(PortfolioDetails) : null;
  const snapshots = details?.history ?? recent;
  const pending = needsHistory && !!snapshots.since;
  const trendRange = pending ? { ...requested, preset: "1m" as const, customRange: null } : requested;
  const hasCurrent = current !== null;
  const range = useMemo(() => prepareOverviewRange({ currency, currentDay, history, trendRange, hasCurrent }),
    [currency, currentDay, history, trendRange.preset, trendRange.customRange, hasCurrent]);
  const trend = useMemo(() => range(current, currentValuationComplete), [range, current, currentValuationComplete]);
  const { sourceSummaries } = useMemo(
    () =>
      buildOverviewSources({
        currentDay,
        currency,
        longbridgeRates,
        priorObservation: comparison.priorObservation,
        recordedSources: regular,
      }),
    [currentDay, currency, longbridgeRates, comparison.priorObservation, regular],
  );
  const reviewSource = recordedSources.find(source => source.kind === "manual" && source.id === review?.sourceId);
  const overviewEmpty = !demoMode && regular.length === 0 && !status?.assets?.accounts.length;
  const available = useMemo(() => availableSnapshots(snapshots, currency), [snapshots, currency]);
  const lastDay = trend.points.at(-1)?.day;
  const visible = lastDay ? available.filter(row => row.day >= trend.points[0].day && row.day <= lastDay) : [];
  const selection = useTrendSelection(visible.map(row => row.day), {
    ...trendRange, currentDay, firstDay: trend.firstDay, scope: currency,
  }, "1m", params.get("day") ? { day: params.get("day")!, from: params.get("since") ?? undefined } : undefined);
  const custom = trendRange.customRange;
  const historical = Boolean(selection.selectedDay || custom);
  const selected = visible.find(row => row.day === (selection.selectedDay ?? custom?.endDay));
  const endpoint = useMemo(() => historical ? selected : current?.complete ? {
    day: currentDay, amount: current.amount, groups: valuation.groups, rates: valuation.exchangeRateObservations,
  } : scopeChanged ? undefined : available.find(row => row.day === currentDay), [historical, selected, current, currentDay, valuation, available, scopeChanged]);
  const from = selection.from ?? (!selection.selectedDay ? custom?.startDay : undefined);
  const start = endpoint && (from ? visible.find(row => row.day === from && from < endpoint.day)
    : historical ? available.findLast(row => row.day < endpoint.day)
    : visible.find(row => row.day < endpoint.day));
  const explanation = useMemo(() => showSensitiveInfo && start && endpoint
    ? explainChange(snapshots, start, endpoint, currency) : null, [showSensitiveInfo, start, endpoint, snapshots, currency]);
  const distributionChange = historical || current?.complete ? explanation : null;
  const interval = showSensitiveInfo ? explanation : start && endpoint ? changeBreakdown(start, endpoint) : null;

  const back = rangeParams(trendRange);
  if (selection.selectedDay) back.set("day", selection.selectedDay);
  if (selection.from) back.set("since", selection.from);
  const periodLabel = historical && !from ? "较上次完整记录变化" : "区间变动";
  const insight = { start, end: endpoint, result: explanation, currency };
  const awaitingUpdate = !historical && currentValuationComplete && !current.complete && !endpoint;
  return (
    <div className="daily-overview" data-portfolio="" data-testid="portfolio-overview-workspace">
      {demoMode ? (
        <WorkbenchPageHeader actionsLabel="总览快捷操作" title="总览" actions={<ReportingCurrencySelect />} />
      ) : <h1 className="portfolio-page-title">总览</h1>}

      {!demoMode && !historical && overviewEmpty && <TzzbOverview connection={connection} today={currentDay} visible={showSensitiveInfo} />}
      {overviewEmpty ? (
        <section
          aria-labelledby="overview-getting-started-title"
          className="daily-overview__getting-started"
        >
          <h2 id="overview-getting-started-title">添加资产来源</h2>
          <div className="daily-overview__getting-started-actions">
            <VibeLink href="/asset-sources/new" variant="primary">
              新增资产来源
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
                <h2>{from ? "期末资产" : "历史资产快照"} · {selected?.day ?? custom?.endDay}</h2>
                <MetricValue useSymbol currency={currency} hidden={!showSensitiveInfo} value={selected?.amount ?? null} unavailableLabel="当日没有完整快照" />
              </div> : <OverviewSummary
              emptyScope={!recordedSources.length && !scope.unavailable.size}
              dailySummary={<DailySummary
                currentDay={currentDay} currency={currency} snapshots={available} history={snapshots}
                opening={opening} sources={regular} demo={demoMode}
                visible={showSensitiveInfo} scheme={profitColorScheme}
              />}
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
                selectionSummary={pending ? details?.historyStatus : selected && <span className="trend-readout">
                  {from ? dateSpan(from, selected.day) : selected.day}
                  {showSensitiveInfo && " · " + amount(selected.amount) + " " + currency}
                </span>}
                expandedDetails={endpoint && showSensitiveInfo && <SnapshotBreakdown {...insight} />}
                entranceKey={demoMode ? "overview-demo" : "overview"}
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
            {(!historical || selected) && <PortfolioDistribution
              from={"/?" + back} initialOthers={params.get("others") === "1"}
              historicalDay={historical ? selected?.day : undefined} profitColorScheme={profitColorScheme}
              currency={currency} endDay={endpoint?.day ?? currentDay}
              explanation={distributionChange} changeLabel={!historical || from ? "区间变动" : "较上次"}
              valuation={selected ? { ...valuation, amount: selected.amount, groups: selected.groups, incomplete: false, missingConversion: false } : valuation} sources={historical ? regular : recordedSources} visible={showSensitiveInfo} demo={demoMode} />}
            {historical && !selected && <p>当日没有完整快照</p>}
          </div>
          {!demoMode && !historical && <TzzbOverview connection={connection} today={currentDay} visible={showSensitiveInfo} />}
          {showSensitiveInfo && !historical && review && reviewSource &&
            <BalanceReview record={review} name={assetSourceDisplayName(reviewSource)} link />}
        </div>
      )}
    </div>
  );
}
