import { useCallback, useMemo, useState, type ComponentProps } from "react";
import { isBookMemberOnDay } from "@/domain/source-investment-book";
import { decimalCompare, decimalDivide } from "@/domain/decimal";
import { investmentReturnTrend, rangeDays } from "@/domain/investment-performance-trend";
import type { BookRecord, InvestmentBookId } from "@/domain/investment-books";
import { calendarPeriod, offsetDay, readInvestmentPeriod, type InvestmentIndex, type InvestmentPeriod, type Period } from "@/domain/investment-periods";
import { DEFAULT_MARKET_BENCHMARK_SYMBOLS, type MarketBenchmarkSymbol } from "@/domain/market-benchmark";
import { AssetGlobalRefreshControl } from "../asset-refresh-controls";
import { AssetTrendPanel, AssetTrendRangeControls, type AssetTrendRangeSelection } from "../asset-trend-panel";
import { useTrendSelection, dateSpan } from "../asset-trend/selection";
import { useInvestmentBookBenchmarkComparison } from "../market-benchmark";
import { MarketBenchmarkControls, MarketBenchmarkFeedback } from "../market-benchmark-controls";
import { profitDirection, type ProfitColorScheme } from "../profit-color-scheme";
import { VibeButton } from "../vibe/vibe-button";
import { VibeSelect } from "../vibe/vibe-field";
import { VibeIcon } from "../vibe/vibe-icon";
import { VibeSegmentedControl } from "../vibe/vibe-segmented-control";
import { BookComposition, type FlowKind } from "./composition";
import { buildBookChartFunding } from "./model";
import { buildPerformanceAssetTrend } from "./performance-asset-trend";
import { PeriodNotice, type PeriodActions } from "./period-notice";
import { PeriodValue } from "./period-values";
import { ReturnBalances } from "./return-balances";
import { useBookReporting } from "./reporting";
import { bookMoney, type InvestmentBookSource } from "./shared";

type Props = {
  year?: string;
  years: string[];
  onYear(year: string): void;
  indexes: InvestmentIndex[];
  historical: InvestmentIndex[];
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

function BookBreakdown({ result, visible, scheme, onBook }: Pick<Props, "visible" | "scheme" | "onBook"> & {result: InvestmentPeriod}) {
  const maximum = result.rows.reduce((max, row) => {
    const absolute = row.profit?.replace(/^-/, "") ?? "0";
    return row.currency === result.currency && decimalCompare(absolute, max) > 0 ? absolute : max;
  }, "0");
  return <section className="book-breakdown slim-section">
    <div className="slim-row"><h2>账本表现</h2><small>{dateSpan(result.period.start, result.period.end)}</small></div>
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
function PerformanceChart({ label, scope, latestDay, startDay, comparisonInput, ...panel }: ComponentProps<typeof AssetTrendPanel> & {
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

  const feedback = benchmark && <MarketBenchmarkFeedback dataState={data} enabled={symbols.length} startDay={startDay} />;
  return <><AssetTrendPanel {...panel}
    benchmark={benchmark}
    metricControls={<>
      {panel.metricControls}
      {benchmark && <MarketBenchmarkControls assetScopeLabel={label} dataState={data}
        focusDay={hoverDay ?? panel.selectedDay ?? latestDay}
        enabledSymbols={symbols} onEnabledSymbolsChange={setSymbols} />}
    </>}
    hoverDay={panel.isSensitiveHidden ? undefined : hoverDay}
    onHoverDay={panel.isSensitiveHidden ? undefined : setHoverDay}
    onSelectDay={(day, touch) => { setHoverDay(undefined); panel.onSelectDay?.(day, touch); }}
    onSelectRange={(from, to) => { setHoverDay(undefined); panel.onSelectRange?.(from, to); }}
    expandedDetails={<>{feedback}{panel.expandedDetails}</>}
  />{feedback}</>;
}

export function BookPerformanceView({ year, years, onYear, indexes, historical, history, trendRange, currentDay, visible, sources, onFunds, onBook,
  scheme, actions }: Props) {
  const single = indexes.length === 1 ? indexes[0].ledger : undefined;
  const label = single?.book.name ?? "全部账本";
  const reporting = useBookReporting();
  const [curve, setCurve] = useState<"return" | "assets">("return");
  const firstDay = indexes.flatMap(entry => entry.ledger.firstTrendDay ?? []).sort()[0];
  const { preset, customRange } = trendRange;
  const days = useMemo(() => rangeDays(preset, currentDay, firstDay, customRange), [preset,currentDay,firstDay,customRange]);
  const start = days[0] ?? currentDay;
  const end = days.at(-1) ?? currentDay;
  const basis = useMemo(() => year ? calendarPeriod(start,end) :
    { start, end, includeStart: preset === "all" }, [start, end, preset, year]);
  const records = useMemo(() => historical.flatMap(entry => entry.ledger.records), [historical]);
  const funding = useMemo(() => buildBookChartFunding(records, history), [records, history]);
  const read = useCallback((period: Period) => readInvestmentPeriod(indexes, period, reporting.currency, reporting.convert),
    [indexes, reporting]);
  const readHistory = useCallback((period: Period) =>
    readInvestmentPeriod(historical, period, reporting.currency, reporting.convert), [historical, reporting]);
  const past = useMemo(() => days.filter(day => day < currentDay).map(day => readHistory({ ...basis, end: day })),
    [readHistory, days, currentDay, basis]);
  const latest = useMemo(() => end === currentDay && days.length ? read(basis) : null, [read, end, currentDay, days, basis]);
  const series = useMemo(() => latest ? [...past, latest] : past, [past, latest]);
  const pastByDay = useMemo(() => new Map(past.map(row => [row.period.end, row])), [past]);
  const valid = useMemo(() => series.filter(row => row.total != null).map(row => row.period.end), [series]);
  const scope = label + preset + start + end + (year ?? "");
  const selection = useTrendSelection(valid, { ...trendRange, currentDay, firstDay, annual:{year,years,onYear}, scope });
  const { selectedDay, from } = selection;
  const result = useMemo(() => {
    const last = basis.includeStart && valid.length ? valid.at(-1)! : end;
    const through = selectedDay ?? last;
    if (from) return read({ start: from, end: through, includeStart: false });
    if (latest && through === latest.period.end) return latest;
    return pastByDay.get(through) ?? read({ ...basis, end: through });
  }, [read, valid, basis, end, selectedDay, from, latest, pastByDay]);
  const today = useMemo(() => read({ start: offsetDay(currentDay, -1), end: currentDay, includeStart:false, calendar:true }),
    [read,currentDay]);
  const rate = curve === "return";
  const returnPoints = useMemo(() => {
    const amounts = investmentReturnTrend(series);
    return series.map((row, index) => ({
      day: row.period.end, amount: amounts[index], events: funding.byDay.get(row.period.end),
      observed: row.total != null,
      status: amounts[index] === null ? "incomplete" as const : "complete" as const,
    }));
  }, [series, funding]);
  const assets = useMemo(() => rate ? null : buildPerformanceAssetTrend(series, indexes, funding, reporting),
    [rate, series, indexes, funding, reporting]);
  const assetScope = single ? `${label}账本估值` : "仅投资账本合计";
  const assetNote = assets && [assets.note, assets.historicalSeries && "虚线为参考估值，仅供查看"]
    .filter(Boolean).join(" · ");
  const benchmarkRows = useMemo(() => {
    const rows = past.map(({ period, total, netInvestment }) => ({ day:period.end, total, netInvestment }));
    // 年度比较也以上年末为基准，图表本身仍从元旦开始。
    if (year) {
      const { total, netInvestment } = readHistory({...basis, end:basis.start});
      rows.unshift({day:basis.start, total, netInvestment});
    }
    return rows;
  }, [past, year, readHistory, basis]);
  // 指数从共同基准日之后算起。起点和首日资金口径相同才可复用，缺值也保留。
  const comparisonPeriod = useCallback((start: string, end: string) => ({
    start, end, includeStart: false, calendar: !!year && start === basis.start,
  }), [year, basis.start]);
  const compare = useCallback((start: string, end: string) => {
    const existing = start === basis.start && !basis.includeStart ? pastByDay.get(end) : undefined;
    return existing ? existing.returnRatio : readHistory(comparisonPeriod(start, end)).returnRatio;
  }, [readHistory, comparisonPeriod, basis, pastByDay]);
  const latestRatio = useCallback((start: string, end: string) =>
    start === basis.start && !basis.includeStart && latest ? latest.returnRatio
      : read(comparisonPeriod(start, end)).returnRatio, [latest, read, basis, comparisonPeriod]);
  const latestPoint = useMemo(() => latest ? {
    day: latest.period.end, total: latest.total, netInvestment: latest.netInvestment,
  } : undefined, [latest]);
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
  const canViewFunds = (day: string) => visible && funding.byDay.get(day)?.some(event => event.kind !== "opening");
  const activeSourceIds = new Set(indexes.flatMap(({ ledger }) => ledger.members
    .filter(member => member.confirmed && isBookMemberOnDay(member, currentDay))
    .map(member => member.sourceId)));
  function compositionYearControl() {
    const value = selectedDay ? "range" : year ?? (preset === "all" ? "all" : "range");
    return <VibeSelect fieldId="composition-year" hideLabel variant="compact" label="资产构成年份"
      options={[
        ...(value === "range" ? [{value:"range",label:"按年",disabled:true}] : []),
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
        <article><small>今日收益</small><PeriodValue currency={today.currency} value={today.profit} scheme={scheme} visible={visible} empty="待更新" /></article>
        <VibeButton type="button" variant="text" onClick={() => onFunds(result.period,"all")}>
          <small>区间净流入 <VibeIcon name="arrow-up-right" /></small>
          <PeriodValue currency={result.currency} value={result.net} signed visible={visible} live />
        </VibeButton>
      </div>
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
      <PerformanceChart hideRange entranceKey="performance" chartHeight={260} label={label} scope={JSON.stringify([scope, selectedDay, from])}
        startDay={basis.start} latestDay={lastPoint?.period.end}
        comparisonInput={{ points: benchmarkRows, records, sources, visible: benchmarkVisible, combinedRatio: compare,
          latest: latestPoint, latestRatio }}
        ariaLabel={label + (rate ? "收益率走势" : "总资产走势")}
        points={assets?.points ?? returnPoints} currency={assets?.currency ?? "%"}
        historicalSeries={assets?.historicalSeries} breakOnMissing fundingOnAxis
        tooltipDetail={rate && single ? (day, touch) => <ReturnBalances
          index={day === currentDay ? indexes[0] : historical[0]} day={day} visible={visible}
          onFunds={touch && canViewFunds(day) ? () => onFunds(basis, "all", day) : undefined} /> : undefined}
        showLineGlow={false} animateCurrencyChange={!rate} variant="source"
        lineType={single && !single.book.automatic ? "stepAfter" : "monotone"}
        formatAmount={bookMoney} isSensitiveHidden={!visible}
        emptyMessage={rate ? "区间内暂无可计算的收益率" : "区间内暂无可用账本估值"}
        metricControls={<>
          <VibeSegmentedControl<typeof curve> label="趋势指标" value={curve} onValueChange={setCurve}
            options={[{value:"return",label:"收益率走势"},{value:"assets",label:"总资产走势"}]} />
          {assets && <small className="earnings-trend-context">{assetScope} · {assets.currency}</small>}
        </>}
        {...selection.chart}
        onSelectFunding={visible ? day => {
          if (canViewFunds(day)) onFunds(basis, "all", day);
          else selection.select(day);
        } : undefined}
        expandedDetails={<>
          {assetNote && <small className="earnings-trend-note">{assetNote}</small>}
          <div className="slim-actions">{selection.controls}
            <PeriodValue scheme={scheme} value={result.profit} visible={visible} currency={result.currency} />
          </div>
        </>}
      >
        {assetNote && <small className="earnings-trend-note">{assetNote}</small>}
      </PerformanceChart>
    </section>
    {single && <BookComposition yearControl={compositionYearControl()} result={result} onFunds={kind => onFunds(result.period,kind)} visible={visible} scheme={scheme} />}
    {visible && single && historyComparison && <details className="slim-evidence">
      <summary>{historyComparison.day} 历史与同步差额 · {bookMoney(historyComparison.difference)} {single.book.currency}</summary>
      <p>历史总额 {bookMoney(historyComparison.historicalTotal)}，自动汇总 {bookMoney(historyComparison.automaticTotal)}。差额不计入出入金。</p>
      <VibeButton type="button" variant="text" onClick={actions.manage}>核对记录</VibeButton>
    </details>}
  </section>;
}
