import { useCallback, useMemo, useState, type ComponentProps } from "react";
import { isBookMemberOnDay } from "@/domain/source-investment-book";
import { decimalCompare, decimalDivide } from "@/domain/decimal";
import { readPerformancePeriod, type PerformancePeriod } from "@/domain/investment-analysis";
import { investmentTrendValues, rangeDays } from "@/domain/investment-performance-trend";
import type { BookRecord, InvestmentBookId } from "@/domain/investment-books";
import { calendarPeriod, offsetDay, type InvestmentIndex, type InvestmentPeriod, type Period } from "@/domain/investment-periods";
import { DEFAULT_MARKET_BENCHMARK_SYMBOLS, type MarketBenchmarkSymbol } from "@/domain/market-benchmark";
import { AssetGlobalRefreshControl } from "../asset-refresh-controls";
import { AssetTrendPanel, AssetTrendRangeControls, type AssetTrendRangeSelection } from "../asset-trend-panel";
import { useTrendSelection, dateSpan } from "../asset-trend/selection";
import { useInvestmentBookBenchmarkComparison } from "../market-benchmark";
import { MarketBenchmarkControls } from "../market-benchmark-controls";
import { profitDirection, type ProfitColorScheme } from "../profit-color-scheme";
import { VibeButton } from "../vibe/vibe-button";
import { VibeSelect } from "../vibe/vibe-field";
import { VibeIcon } from "../vibe/vibe-icon";
import { VibeSegmentedControl } from "../vibe/vibe-segmented-control";
import { BookComposition, type FlowKind } from "./composition";
import { buildBookChartFunding } from "./model";
import { DEFAULT_PERFORMANCE_PRESET } from "./navigation";
import { PeriodNotice, type PeriodActions } from "./period-notice";
import { PeriodValue } from "./period-values";
import { useBookReporting } from "./reporting";
import { bookMoney, type InvestmentBookSource } from "./shared";

type Props = {
  year?: string;
  years: string[];
  onYear(year: string): void;
  indexes: InvestmentIndex[];
  scheme: ProfitColorScheme;
  sources: InvestmentBookSource[];
  history: BookRecord[];
  visible: boolean;
  currentDay: string;
  trendRange: AssetTrendRangeSelection;
  onBook(id: InvestmentBookId): void;
  onFunds(period: Period, kind: FlowKind, day?: string): void;
  actions: PeriodActions;
};

function estimateNotes(result: PerformancePeriod, { rate, baseline, coveredBy }: {
  rate?: boolean;
  baseline?: PerformancePeriod;
  coveredBy?: PerformancePeriod;
} = {}) {
  const active = result.rows.filter(row => row.active);
  const notes: string[] = [];
  for (const { book, openingCarriedFrom, closingCarriedFrom: last } of active) {
    const first = baseline ? baseline.rows.find(row => row.book.id === book.id)?.closingCarriedFrom : openingCarriedFrom;
    const name = active.length > 1 ? book.name : "";
    const shown = coveredBy?.rows.find(row => row.active && row.book.id === book.id);
    const covered = (day: string) => shown?.openingCarriedFrom === day || shown?.closingCarriedFrom === day;
    if (first && first !== last && !covered(first)) notes.push(`${name}期初沿用 ${first} 估值`);
    if (last && !covered(last)) notes.push(`${name}${first && first !== last ? "期末" : ""}沿用 ${last} 估值`);
  }
  // 单账收益率按原币计算，折算金额用到的汇率不影响这条曲线。
  if (!rate || active.length > 1) {
    for (const { quote, day } of result.carriedRates) {
      if (!coveredBy?.carriedRates.some(rate => rate.quote === quote && rate.day === day)) {
        notes.push(`USD/${quote} 沿用 ${day} 汇率`);
      }
    }
  }
  return notes;
}

function BookBreakdown({ result, visible, scheme, onBook }: Pick<Props, "visible" | "scheme" | "onBook"> & {result: InvestmentPeriod}) {
  const maximum = result.rows.reduce((max, row) => {
    const absolute = row.profit?.replace(/^-/, "") ?? "0";
    return row.currency === result.currency && decimalCompare(absolute, max) > 0 ? absolute : max;
  }, "0");
  return <section className="book-breakdown slim-section">
    <div className="slim-row"><h2>账本表现</h2><small>{dateSpan(result.displayStart, result.period.end)}</small></div>
    <div className="slim-table-wrap">
      <table className="slim-table">
        <thead><tr><th>账本</th><th>投资收益</th><th>收益率</th><th>净流入</th><th>期末资产</th></tr></thead>
        <tbody>{result.rows.map(row => {
          const { book, profit, currency } = row;
          const width = visible && profit != null && maximum !== "0" && currency === result.currency
            ? Number(decimalDivide(profit.replace(/^-/, ""), maximum)) * 100 : 0;
          return <tr key={book.id} onClick={event => {
            if (!(event.target as Element).closest("button")) onBook(book.id);
          }}>
            <td><VibeButton type="button" variant="text" size="compact" onClick={() => onBook(book.id)}>
              {book.name}<VibeIcon name="arrow-right" /></VibeButton></td>
            <td><div className="book-profit">
              <i className="profit-color-value" data-profit-color-scheme={scheme}
                data-profit-direction={visible && profit !== null ? profitDirection(profit) : undefined}>
                <span style={{ width: width + "%" }} />
              </i>
              <PeriodValue scheme={scheme} visible={visible} currency={currency} value={profit} /></div></td>
            <td><PeriodValue scheme={scheme} visible={visible} value={row.returnRatio} /></td>
            <td><PeriodValue visible={visible} currency={currency} signed value={row.net} /></td>
            <td><PeriodValue visible={visible} currency={currency} value={row.total} /></td>
          </tr>;
        })}</tbody>
      </table>
    </div>
  </section>;
}

// 指数返回和指针移动只更新走势图，不重新渲染收益摘要、账本表现和资金明细。
function PerformanceChart({ label, scope, latestDay, startDay, comparisonInput, series, curve, funding, ...panel }:
  Omit<ComponentProps<typeof AssetTrendPanel>, "points" | "currency"> & {
  series: PerformancePeriod[];
  curve: "return" | "profit";
  funding: ReturnType<typeof buildBookChartFunding>;
  label: string;
  scope: string;
  latestDay?: string;
  startDay: string;
  comparisonInput: Omit<Parameters<typeof useInvestmentBookBenchmarkComparison>[0], "enabledSymbols">;
}) {
  const [symbols, setSymbols] = useState<MarketBenchmarkSymbol[]>([...DEFAULT_MARKET_BENCHMARK_SYMBOLS]);
  const [hoverDay, setHoverDay] = useState<string>();
  // 实时报价保留悬停日期。账本、区间或选点变化时，让指标跟随新选择。
  const [previousScope, setPreviousScope] = useState(scope);
  if (previousScope !== scope) {
    setPreviousScope(scope);
    setHoverDay(undefined);
  }
  const data = useInvestmentBookBenchmarkComparison({ ...comparisonInput, enabledSymbols: symbols });
  const comparison = data.kind === "ready" ? data.comparison : null;
  const benchmark = useMemo(() => comparisonInput.visible ? {
    assetScopeLabel: label, comparison, enabledSymbols: symbols, returnComparison: true,
  } : null, [comparisonInput.visible, label, comparison, symbols]);

  const reporting = useBookReporting();
  const baselineDay = comparison?.baselineDay;
  const chart = useMemo(() => {
    // 指数可能从区间中途开始，提示也要使用共同基准日实际沿用的估值。
    const baseline = baselineDay && baselineDay !== startDay
      ? series.find(row => row.period.end === baselineDay) : undefined;
    const { currency, amounts } = investmentTrendValues(series, curve, reporting.currency);
    const points = series.map((row, index) => {
      const day = row.period.end;
      const amount = amounts[index];
      const notes = row.total != null && (!baseline || day >= baseline.period.end)
        ? estimateNotes(row, { rate: curve === "return", baseline }) : [];
      return { day, amount, events: funding.byDay.get(day), observed: row.total != null && !notes.length,
        estimateNotes: notes.length ? notes : undefined,
        unavailableLabel: row.missingFX && row.total === null && row.rows.filter(item => item.active).length > 1
          ? "缺少可用历史汇率" : undefined,
        status: amount === null ? "incomplete" as const : notes.length ? "expired" as const : "complete" as const };
    });
    return { points, currency };
  }, [curve, series, reporting.currency, funding, baselineDay, startDay]);

  return <AssetTrendPanel {...panel} {...chart}
    benchmark={benchmark}
    metricControls={<>
      {panel.metricControls}
      {benchmark && <MarketBenchmarkControls assetScopeLabel={label} dataState={data}
        focusDay={hoverDay ?? panel.selectedDay ?? latestDay}
        enabledSymbols={symbols} startDay={startDay} onEnabledSymbolsChange={setSymbols} />}
    </>}
    hoverDay={panel.isSensitiveHidden ? undefined : hoverDay}
    onHoverDay={panel.isSensitiveHidden ? undefined : setHoverDay}
    onSelectDay={day => { setHoverDay(undefined); panel.onSelectDay?.(day); }}
    onSelectRange={(from, to) => { setHoverDay(undefined); panel.onSelectRange?.(from, to); }}
  />;
}

export function BookPerformanceView({ year, years, onYear, indexes, history, trendRange, currentDay, visible, sources, onFunds, onBook,
  scheme, actions }: Props) {
  const single = indexes.length === 1 ? indexes[0].ledger : undefined;
  const label = single?.book.name ?? "全部账本";
  const reporting = useBookReporting();
  const [curve, setCurve] = useState<"return" | "profit">("return");
  const firstDay = indexes.flatMap(entry => entry.ledger.firstTrendDay ?? []).sort()[0];
  const { preset, customRange } = trendRange;
  const days = useMemo(() => rangeDays(preset, currentDay, firstDay, customRange), [preset,currentDay,firstDay,customRange]);
  const start = days[0] ?? currentDay;
  const end = days.at(-1) ?? currentDay;
  const basis = useMemo(() => year ? calendarPeriod(start,end) :
    { start, end, includeStart: preset === "all" }, [start, end, preset, year]);
  const records = useMemo(() => indexes.flatMap(entry => entry.ledger.records), [indexes]);
  const funding = useMemo(() => buildBookChartFunding(records, history), [records, history]);
  const read = useCallback((period: Period) => readPerformancePeriod(indexes, period, reporting.currency, reporting.analysisRates),
    [indexes, reporting]);
  const series = useMemo(() => days.map(day => read({ ...basis, end: day })), [read, days, basis]);
  const byDay = useMemo(() => new Map(series.map(row => [row.period.end, row])), [series]);
  const valid = useMemo(() => series.filter(row => row.total != null).map(row => row.period.end), [series]);
  const scope = label + preset + start + end + (year ?? "");
  const selection = useTrendSelection(valid, { ...trendRange, currentDay, firstDay, annual:{year,years,onYear}, scope, includesEstimates:true },
    DEFAULT_PERFORMANCE_PRESET);
  const { selectedDay, from } = selection;
  const result = useMemo(() => {
    const last = basis.includeStart && valid.length ? valid.at(-1)! : end;
    const through = selectedDay ?? last;
    if (from) return read({ start: from, end: through, includeStart: false });
    return byDay.get(through) ?? read({ ...basis, end: through });
  }, [read, valid, basis, end, selectedDay, from, byDay]);
  const today = useMemo(() => read({ start: offsetDay(currentDay, -1), end: currentDay, includeStart:false, calendar:true }),
    [read,currentDay]);
  const estimates = visible ? estimateNotes(result) : [];
  const todayEstimates = visible && today.profit !== null ? estimateNotes(today, { coveredBy: result }) : [];
  const summaryNotes = [
    estimates.length ? `估算依据 · ${estimates.join("，")}` : "",
    todayEstimates.length ? `今日收益估算 · ${todayEstimates.join("，")}` : "",
  ].filter(Boolean);
  const rate = curve === "return";
  const benchmarkRows = useMemo(() => {
    const rows = series.map(({ period, total, netInvestment }) => ({ day:period.end, total, netInvestment }));
    // 年度比较也以上年末为基准，图表本身仍从元旦开始。
    if (year) {
      const { total, netInvestment } = read({...basis, end:basis.start});
      rows.unshift({day:basis.start, total, netInvestment});
    }
    return rows;
  }, [series, year, read, basis]);
  const compare = useCallback((start: string, end: string) => {
    // 指数从共同基准日之后算起。起点和首日资金口径相同才可复用，缺值也保留。
    const existing = start === basis.start && !basis.includeStart ? byDay.get(end) : undefined;
    if (existing) return existing.returnRatio;
    return read({ start, end, includeStart: false, calendar: !!year && start === basis.start }).returnRatio;
  }, [read, year, basis, byDay]);
  const lastPoint = series.findLast(row => row.returnRatio != null);
  const benchmarkVisible = rate && visible && !!lastPoint;
  const comparable = useMemo(() => {
    if (!visible || result.profit !== null) return null;
    const complete = (row: InvestmentPeriod) => row.total !== null && row.netInvestment !== null;
    const last = series.findLast(complete);
    if (!last) return null;
    // 起止两天各自完整，仍可能包含中途才开始记账的账本。按按钮实际使用的普通区间再算一次。
    const earliest = indexes.flatMap(({ ledger }, i) =>
      last.rows[i].active && ledger.opening ? [ledger.opening.day] : []).sort().at(-1) ?? start;
    const from = series.find(row => row.period.end >= earliest && complete(row))?.period.end;
    const to = last.period.end;
    if (!from || from >= to || read({ start: from, end: to, includeStart: false }).profit === null) return null;
    return { startDay: from, endDay: to };
  }, [visible, result, series, indexes, start, read]);
  const historyComparison = single?.historyComparison;
  const activeSourceIds = new Set(indexes.flatMap(({ ledger }) => ledger.members
    .filter(member => member.confirmed && isBookMemberOnDay(member, currentDay))
    .map(member => member.sourceId)));
  function compositionYearControl() {
    const value = selectedDay ? null : year ?? (preset === "all" ? "all" : null);
    return <VibeSelect fieldId="composition-year" hideLabel variant="compact" label="资产构成区间"
      placeholder={selectedDay ? "所选区间" : preset === "7d" ? "1周" : preset === "1m" ? "1月" : "自定义"}
      options={[
        ...years.map(value => ({value,label:value + " 年"})),
        {value:"all",label:"记账以来"},
      ]} value={value} onValueChange={next => {
        if (next === "all") selection.chart.range.onChange("all",null);
        else {
          selection.reset();
          onYear(next);
        }
      }} />;
  }
  return <section className="earnings-analysis slim-section" aria-label="收益分析">
    <section className="earnings-stats slim-section">
      <div className="slim-row">
        <div className="slim-total">
          <div className="slim-actions"><strong>投资收益</strong>
            {result.period.end !== currentDay && <small>截至 {result.period.end}</small>}
            {result.period.end === currentDay && <AssetGlobalRefreshControl currentDay={currentDay}
              sources={sources.filter(source => activeSourceIds.has(source.id))} hideSourceNames={!visible} />}
          </div>
          <div><PeriodValue scheme={scheme} currency={result.currency} value={result.profit} visible={visible} live /></div>
        </div>
        <div className="slim-actions">{selection.controls}<AssetTrendRangeControls range={selection.chart.range} /></div>
      </div>
      <div className="earnings-secondary">
        <article><small>投资收益率</small><PeriodValue value={result.returnRatio} visible={visible} scheme={scheme} live /></article>
        <article>
          <small>今日收益</small>
          <PeriodValue currency={today.currency} value={today.profit} scheme={scheme} visible={visible} empty="待更新" />
        </article>
        <VibeButton type="button" variant="text" onClick={() => onFunds(result.period,"all")}>
          <small>区间净流入 <VibeIcon name="arrow-up-right" /></small>
          <PeriodValue currency={result.currency} value={result.net} signed visible={visible} live />
        </VibeButton>
      </div>
      {summaryNotes.length > 0 && <small className="earnings-note">{summaryNotes.join("。")}</small>}
      {visible && <PeriodNotice result={result} actions={actions}>
        {comparable && <VibeButton type="button" variant="text" size="compact"
          onClick={() => selection.chart.range.onChange("custom", comparable)}>
          查看可计算区间 {dateSpan(comparable.startDay, comparable.endDay)}</VibeButton>}
      </PeriodNotice>}
      {visible && result.missingFX && result.rows.filter(row => row.active).length === 1 &&
        <small>缺少期末汇率，金额按账本原币 {result.currency} 显示。</small>}
    </section>
    {!single && <BookBreakdown result={result} visible={visible} scheme={scheme} onBook={onBook} />}
    <section className="earnings-chart" aria-label="投资走势">
      <PerformanceChart hideRange chartHeight={260} label={label} scope={JSON.stringify([scope, selectedDay, from])}
        startDay={basis.start} latestDay={lastPoint?.period.end}
        comparisonInput={{ points: benchmarkRows, records, sources, visible: benchmarkVisible, combinedRatio: compare }}
        ariaLabel={label + (rate ? "收益率走势" : "累计收益走势")} series={series} curve={curve} funding={funding}
        showLineGlow={false} animateCurrencyChange={!rate} variant="source"
        lineType={single && !single.book.automatic ? "stepAfter" : "monotone"}
        formatAmount={bookMoney} isSensitiveHidden={!visible}
        emptyMessage={rate ? "区间内暂无可计算的收益率" : "区间内暂无可计算的收益"}
        metricControls={<VibeSegmentedControl<typeof curve> label="趋势指标" value={curve} onValueChange={setCurve}
          options={[{value:"return",label:"收益率"},{value:"profit",label:"累计收益"}]} />}
        {...selection.chart}
        onSelectDay={day => {
          if (visible && funding.byDay.get(day)?.some(event => event.kind !== "opening")) onFunds(basis, "all",day);
          else selection.select(day);
        }}
        expandedDetails={<div className="slim-actions">{selection.controls}
          <PeriodValue scheme={scheme} value={result.profit} visible={visible} currency={result.currency} />
          {estimates.length > 0 && <small>估算依据 · {estimates.join("，")}</small>}</div>}
      />
    </section>
    {single && <BookComposition yearControl={compositionYearControl()} result={result} onFunds={kind => onFunds(result.period,kind)} visible={visible} scheme={scheme} />}
    {visible && single && historyComparison && <details className="slim-evidence">
      <summary>{historyComparison.day} 历史与同步差额 · {bookMoney(historyComparison.difference)} {single.book.currency}</summary>
      <p>历史总额 {bookMoney(historyComparison.historicalTotal)}，自动汇总 {bookMoney(historyComparison.automaticTotal)}。差额不计入出入金。</p>
      <VibeButton type="button" variant="text" onClick={actions.manage}>核对记录</VibeButton>
    </details>}
  </section>;
}
