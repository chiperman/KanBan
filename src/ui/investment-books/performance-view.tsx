import { VibeDisclosure } from "@/ui/vibe/vibe-disclosure";
import { decimalMultiply } from "@/domain/decimal";
import {
  createInvestmentBookIntervalAnalyzer,
  type BookViewState,
} from "@/domain/investment-books";
import { type MarketBenchmarkSymbol } from "@/domain/market-benchmark";
import { AssetFinancialValue } from "@/ui/asset-financial-value";
import { AssetTrendPanel, AssetTrendRangeControls } from "@/ui/asset-trend-panel";
import { useInvestmentBookBenchmarkComparison } from "@/ui/market-benchmark";
import { MarketBenchmarkControls } from "@/ui/market-benchmark-controls";
import { formatShanghaiDayLabel, formatShanghaiFullDayLabel } from "@/ui/shanghai-date-time";
import { VibeRadio, VibeRadioGroup } from "@/ui/vibe/vibe-radio";
import { VibeMetric } from "@/ui/vibe/vibe-data-instrument";
import { VibeNotice } from "@/ui/vibe/vibe-notice";
import { useMemo } from "react";

import { buildBookChartFunding, buildBookChartPoints, buildBookRange } from "./model";
import { bookMoney, type InvestmentBookSource } from "./shared";

import type { AssetTrendRangeSelection } from "@/ui/asset-trend-panel";
import type { BookAnalysis } from "./model";

type PerformanceViewProps = {
  analysis: BookAnalysis;
  historyComparison: BookAnalysis["historyComparison"];
  state: BookViewState;
  sources: InvestmentBookSource[];
  showSensitiveInfo: boolean;
  enabledSymbols: MarketBenchmarkSymbol[];
  setEnabledSymbols(value: MarketBenchmarkSymbol[]): void;
  trendRange: AssetTrendRangeSelection;
  currentDay: string;
  curve: "return" | "total";
  setCurve(value: "return" | "total"): void;
};

export function BookPerformanceView({
  analysis,
  historyComparison,
  state,
  sources,
  showSensitiveInfo,
  enabledSymbols,
  setEnabledSymbols,
  trendRange,
  currentDay,
  curve,
  setCurve,
}: PerformanceViewProps) {
  const { preset, customRange } = trendRange;
  const { days, isInterval, startDay, endDay } = useMemo(
    () => buildBookRange({ analysis, currentDay, trendRange: { preset, customRange } }),
    [analysis, currentDay, preset, customRange],
  );
  const bookId = analysis.book.id;
  const current = analysis.summary;
  const { firstValuationDay, fundingProjection } = analysis;
  const analyzeInterval = useMemo(
    () => createInvestmentBookIntervalAnalyzer({ points: analysis.points, state, bookId, startDay }),
    [analysis.points, state, bookId, startDay],
  );
  const interval = useMemo(() => analyzeInterval(endDay), [analyzeInterval, endDay]);
  const funding = useMemo(() => buildBookChartFunding(analysis.records, state.records), [analysis.records, state.records]);
  const selectedPoints = useMemo(
    () => !days.length ? [] : isInterval
      ? analysis.points.filter(point => point.day >= startDay && point.day <= endDay)
      : analysis.points,
    [analysis.points, days.length, isInterval, startDay, endDay],
  );
  const benchmarkVisible = curve === "return" && showSensitiveInfo;
  const benchmarkDataState = useInvestmentBookBenchmarkComparison({
    enabledSymbols,
    points: selectedPoints,
    records: analysis.records,
    sources,
    visible: benchmarkVisible,
  });
  const points = useMemo(
    () => buildBookChartPoints({
      days, isInterval, startDay, analysis, analyzeInterval, curve, funding,
    }),
    [days, isInterval, startDay, analysis, analyzeInterval, curve, funding],
  );
  const performance = isInterval ? interval : current;
  const returnRatio = performance?.returnRatio;
  const onlyRateUnavailable = performance?.profit != null && returnRatio == null;
  const metrics = [
    {
      label: isInterval ? "期末资产" : "资产总额",
      value: performance?.total,
      unit: analysis.book.currency,
    },
    {
      label: isInterval ? "区间净流入" : "累计净投入",
      value: isInterval ? interval.netCashflow : (current?.netInvestment ?? null),
      unit: analysis.book.currency,
    },
    {
      label: isInterval ? "区间收益" : "累计收益",
      value: performance?.profit,
      unit: analysis.book.currency,
    },
    {
      label: isInterval ? "区间收益率" : "累计收益率",
      value: returnRatio == null ? null : decimalMultiply(returnRatio, "100"),
      unavailableLabel: onlyRateUnavailable ? "暂不可算" : undefined,
      unit: "%",
    },
  ];
  const chartRange = { ...trendRange, currentDay, firstDay: analysis.firstTrendDay ?? undefined };
  const fundingNotice = isInterval ? analysis.fundingMissingReason : analysis.summaryMissingReason;
  let performanceNotice: string | null = null;
  if (onlyRateUnavailable) {
    if (!isInterval && current?.day === analysis.opening?.day) {
      performanceNotice = "估值与期初本金在同一天。计算累计收益率需要正的加权本金和之后的完整估值。";
    } else if (showSensitiveInfo) {
      performanceNotice = "按出入金时间加权后，本金为零或负数，无法计算收益率。";
    }
  } else if (isInterval && interval.profit === null) {
    const start = selectedPoints[0];
    if (analysis.opening && startDay < analysis.opening.day) {
      performanceNotice = `区间起点早于期初本金日 ${analysis.opening.day}。请从该日起选择两个有完整估值的日期。`;
    } else if (start?.day !== startDay || start.total === null || interval.total === null) {
      performanceNotice = "所选起止日期缺少完整资产估值，区间收益暂不可算。可调整日期，或在记账记录中补齐估值。";
    } else if (startDay === endDay) {
      performanceNotice = "计算区间收益需选择至少两个日期。";
    }
  }

  return (
    <section className="source-performance" aria-label={`${analysis.book.name}投资表现`}>
      <div className="investment-books__metrics">
        {metrics.map((metric, index) => (
          <article key={metric.label}>
            {index === 0 ? (
              <h2 className="investment-books__metric-title">{metric.label}</h2>
            ) : <p className="investment-books__metric-label">{metric.label}</p>}
            {metric.value == null ? (
              <p className="investment-books__metric-unavailable">{metric.unavailableLabel ?? "数据不足"}</p>
            ) : (
              <VibeMetric
                animate={false}
                masked={!showSensitiveInfo}
                value={bookMoney(metric.value)}
                unit={metric.unit}
              />
            )}
            {index === 0 && (isInterval || current?.total != null) ? (
              <p className="investment-books__metric-date">
                {isInterval ? `${startDay} 至 ${endDay}` : `截至 ${current?.day}`}
              </p>
            ) : null}
          </article>
        ))}
      </div>
      {fundingNotice ? <VibeNotice tone="info" role="status">{fundingNotice}</VibeNotice> : null}
      {performanceNotice ? <VibeNotice tone="info" role="status">{performanceNotice}</VibeNotice> : null}
      {showSensitiveInfo && historyComparison ? (
        <VibeDisclosure className="daily-trend-details investment-books__reconciliation" summary={<>
            <span className="investment-books__reconciliation-label">
              <time dateTime={historyComparison.day}>
                {historyComparison.day}
              </time>
              <span>历史与同步差额</span>
            </span>
            <span className="investment-books__reconciliation-amount">
              <AssetFinancialValue unit={analysis.book.currency}>
                {bookMoney(historyComparison.difference)}
              </AssetFinancialValue>
            </span>
          </>}>
          <div className="daily-trend-details-content">
            <dl>
              <div>
                <dt>历史总额</dt>
                <dd>
                  <AssetFinancialValue unit={analysis.book.currency}>
                    {bookMoney(historyComparison.historicalTotal)}
                  </AssetFinancialValue>
                </dd>
              </div>
              <div>
                <dt>自动汇总</dt>
                <dd>
                  <AssetFinancialValue unit={analysis.book.currency}>
                    {bookMoney(historyComparison.automaticTotal)}
                  </AssetFinancialValue>
                </dd>
              </div>
            </dl>
            <p>
              请核对采集时间和来源范围。
              {bookId === "crypto"
                ? "默认按日采用导入总额或完整的自动同步金额，手动选择优先。"
                : "默认在历史截止日后接入自动同步，手动选择优先。"}
              差额不会补成入金，两份金额不会相加。
            </p>
          </div>
        </VibeDisclosure>
      ) : null}
      <section className="investment-books__chart" aria-label="投资走势">
        <AssetTrendPanel
          benchmark={
            benchmarkVisible
              ? {
                  assetScopeLabel: analysis.book.name,
                  comparison:
                    benchmarkDataState.kind === "ready" ? benchmarkDataState.comparison : null,
                  enabledSymbols,
                  returnComparison: true,
                }
              : null
          }
          range={chartRange}
          showRangeControls={false}
          metricControls={
            <header className="investment-books__chart-toolbar">
              <VibeRadioGroup className="investment-books__curve-options" label="趋势指标" value={curve} onValueChange={setCurve}>
                <VibeRadio value="total" variant="tab" size="compact">总资产</VibeRadio>
                <VibeRadio value="return" variant="tab" size="compact">收益率</VibeRadio>
              </VibeRadioGroup>
              <AssetTrendRangeControls range={chartRange} showCustomRangeLabel={false} />
            </header>
          }
          ariaLabel={`${analysis.book.name}${curve === "return" ? "收益率走势" : "总资产趋势"}`}
          currency={curve === "return" ? "%" : analysis.book.currency}
          formatAmount={bookMoney}
          formatDay={formatShanghaiDayLabel}
          dateAxisPresentation="compact"
          chartHeight={320}
          emptyMessage={curve === "total" ? "所选区间暂无资产估值" : "所选区间暂无可计算的收益率"}
          points={points}
          isSensitiveHidden={!showSensitiveInfo}
          showLineGlow={false}
          variant="source"
        >
          {benchmarkVisible ? (
            <MarketBenchmarkControls
              assetScopeLabel={analysis.book.name}
              dataState={benchmarkDataState}
              enabledSymbols={enabledSymbols}
              formatDay={formatShanghaiFullDayLabel}
              onEnabledSymbolsChange={setEnabledSymbols}
              returnComparison
              returnLabel={isInterval ? "区间收益率" : "累计收益率"}
            />
          ) : null}
          {fundingProjection && endDay >= fundingProjection.from &&
          (!fundingProjection.until || startDay < fundingProjection.until) ? (
            <p className="trend-note">
              {fundingProjection.until && fundingProjection.until !== firstValuationDay
                ? `${formatShanghaiFullDayLabel(fundingProjection.until)} 前的总资产按累计资金推算，推算金额不计入收益率。`
                : curve === "total"
                ? firstValuationDay
                  ? `资产估值始于 ${formatShanghaiFullDayLabel(firstValuationDay)}；此前总资产按累计资金推算。`
                  : "当前没有真实资产估值，总资产按累计资金推算。"
                : firstValuationDay
                  ? `真实资产估值始于 ${formatShanghaiFullDayLabel(firstValuationDay)}；此前收益率留空，可切换「总资产」查看累计资金。`
                  : "当前没有真实资产估值，暂不能计算收益率；累计资金可切换「总资产」查看。"}
            </p>
          ) : null}
        </AssetTrendPanel>
      </section>
      <VibeDisclosure className="daily-trend-details" summary="计算口径">
        <div className="daily-trend-details-content">
          <p>
            累计指标截至最近完整估值日。首次估值前，总资产按期初本金和累计出入金推算。{analysis.book.automatic
              ? "数据不完整时，图中沿用此前的金额。可在记账记录中补录当天总额。"
              : "两次记录之间沿用上次的资产金额。"}
            推算和沿用的金额只供查看。区间收益需要起止日都有完整估值。
          </p>
          <p>
            区间收益 = 期末资产 − 起点资产 −
            区间净流入。估值按日末计，净流入包含起点之后、终点当日及之前的入金减出金；起点当日资金已包含在起点资产中。记账记录展示全部日期的生效记录。
          </p>
          <p>
            累计收益 = 资产总额 − 期初本金 − 累计入金 + 累计出金。收益率采用 Modified Dietz
            扣除入出金影响，不年化；指数对比从共同可用起点重新计算，起点见图上标记。
          </p>
          <p>
            指数不含分红，按各自本币计算，不折算汇率。使用上海当日零点前已收盘日 K，休市沿用前收盘。
          </p>
          <p>
            {bookId === "crypto"
              ? "默认采用导入总额或当天最新完整同步金额。手动记录优先，可按日切回自动同步。"
              : bookId === "a-shares"
                ? "导入历史与手工资产按日期合并，同日金额不一致时采用核对后选择的总额，历史空白日期可补录。"
                : "默认在导入历史截止日后接入自动同步。手动记录优先，可按日切回自动同步。"}
            同一天只计一个总额。
          </p>
          <p>
            虚拟货币合并交易所、钱包和手动补充来源。账内互转不增加本金；三本账之间转账需分别记录一笔出金、一笔入金。
          </p>
        </div>
      </VibeDisclosure>
    </section>
  );
}
