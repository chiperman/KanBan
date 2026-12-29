import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { isCalendarDay } from "@/shared/guards";
import { calendarPeriod, inPeriod, offsetDay, readInvestmentPeriod, type InvestmentPeriod, type Period } from "@/domain/investment-periods";
import { VibeButton } from "../vibe/vibe-button";
import { VibeSelect } from "../vibe/vibe-field";
import { VibeIcon } from "../vibe/vibe-icon";
import { VibeSegmentedControl } from "../vibe/vibe-segmented-control";
import { CalendarDetail, type CalendarContext } from "./calendar-detail";
import { clearIntervalFilter, flowPeriod, setEarningsParams } from "./navigation";
import { PeriodValue, periodAmount, withdrawalMagnitude } from "./period-values";
import { useBookReporting } from "./reporting";
import { PeriodNotice } from "./period-notice";

const weeks = ["周一","周二","周三","周四","周五","周六","周日"];

function monthAt(date: string, delta: number) {
  const result = new Date(date.slice(0,7) + "-01T00:00:00Z");
  result.setUTCMonth(result.getUTCMonth() + delta);
  return result.toISOString().slice(0,10);
}

// 流水模式保留双向金额，避免同一天有进有出时净额掩盖实际交易。
function calendarFlows(value: InvestmentPeriod, incoming: boolean, outgoing: boolean) {
  return [
    ...(incoming ? [{label:"入金", amount:value.incoming}] : []),
    ...(outgoing ? [{label:"出金", amount:value.outgoing}] : []),
  ];
}

export function EarningsCalendar(props: CalendarContext) {
  const { indexes, currentDay, visible, scheme } = props;
  const params = useSearchParams();
  const reporting = useBookReporting();
  const [compare, setCompare] = useState(false);
  const chosen = params.get("date");
  const date = isCalendarDay(chosen) && chosen <= currentDay && chosen >= "1900-01-01" ? chosen : currentDay;
  const yearly = params.get("calendar") === "year";
  const showFunds = params.get("metric") === "flows";
  const interval = flowPeriod(params,currentDay);
  const firstDay = indexes.flatMap(index => index.ledger.firstTrendDay ?? []).sort()[0] ?? currentDay;
  const periodKey = date.slice(0,yearly ? 4 : 7);
  const start = yearly ? periodKey + "-01-01" : periodKey + "-01";
  const months = yearly ? 12 : 1;
  const next = monthAt(start,months);
  const limit = (day: string) => day < currentDay ? day : currentDay;
  const end = limit(offsetDay(next,-1));
  const minYear = Math.max(1900, Math.min(Number(firstDay.slice(0,4)), Number(currentDay.slice(0,4)) - 2));
  const min = String(minYear) + "-01-01";
  const options = useMemo(() => {
    const entries = [];
    for (let first = min; first <= currentDay; first = monthAt(first,months)) {
      entries.push({value:first, label:first.slice(0,4) + " 年" + (yearly ? "" : " " + first.slice(5,7) + " 月")});
    }
    return entries.reverse();
  }, [min,currentDay,months,yearly]);
  const read = (period: Period) => readInvestmentPeriod(indexes,period,reporting.currency,reporting.convert);
  const flows = useMemo(() => indexes.flatMap(index => index.ledger.records.filter(row =>
    row.kind === "deposit" || row.kind === "withdrawal")).sort((a,b) =>
      b.day.localeCompare(a.day) || b.recordedAt.localeCompare(a.recordedAt)), [indexes]);
  const summary = read(interval ?? calendarPeriod(start,end));
  const weekdays = (new Date(start).getUTCDay() + 6) % 7;
  const count = yearly ? 12 : Number(offsetDay(next,-1).slice(-2));
  const cells = Array.from({length:count},(_,i) => {
    const first = yearly ? monthAt(start,i) : offsetDay(start,i);
    const last = yearly ? offsetDay(monthAt(first,1),-1) : first;
    const future = first > currentDay;
    const selected = !interval && first <= date && last >= date;
    const period = calendarPeriod(first,limit(last));
    const events = flows.filter(row => inPeriod(row.day,period));
    const muted = !!interval && (last < interval.start || (!interval.includeStart && last === interval.start) || first > interval.end);
    return { first, last, future, selected, muted, events, period, value: future ? null : read(period) };
  });
  const detail = interval ? summary : cells.find(row => row.selected)!.value!;
  function choose(day: string, year = yearly) {
    setEarningsParams({date:limit(day), calendar:year ? "year" : undefined, ...clearIntervalFilter});
  }
  function move(first: string) {
    const wanted = yearly ? first.slice(0,4) + date.slice(4,7) + "-01" : first;
    const last = offsetDay(monthAt(wanted,1),-1);
    const target = wanted.slice(0,8) + date.slice(-2);
    choose(target > last ? last : target);
  }
  const prefix = interval ? "区间" : yearly ? "年" : "月";
  const flowPrefix = interval ? prefix : "本" + prefix;
  return <section aria-label="每日记录" className="earnings-calendar slim-section slim-enter">
    <header className="slim-row">
      <div className="daily-results">
        {showFunds ? <>
          <article><small>{flowPrefix}入金</small>
            <PeriodValue value={summary.incoming} visible={visible} currency={summary.currency} live /></article>
          <article><small>{flowPrefix}出金</small>
            <PeriodValue value={withdrawalMagnitude(summary.outgoing)} visible={visible} currency={summary.currency} live /></article>
        </> : <>
          <article><small>{prefix}收益</small>
            <PeriodValue value={summary.profit} visible={visible} scheme={scheme} currency={summary.currency} live /></article>
          <article><small>收益率</small>
            <PeriodValue value={summary.returnRatio} visible={visible} scheme={scheme} live /></article>
        </>}
      </div>
      <div className="slim-actions calendar-controls">
        <VibeSegmentedControl label="记录指标" value={showFunds ? "flows" : "earnings"}
          options={[{value:"earnings",label:"收益"},{value:"flows",label:"流水"}]}
          onValueChange={metric => setEarningsParams({metric, pane:undefined,...clearIntervalFilter})} />
        <div className="calendar-period">
          <VibeButton type="button" size="compact" shape="square" variant="text" disabled={start <= min}
            aria-label={yearly ? "上一年" : "上个月"} onClick={() => move(monthAt(start,-months))}><VibeIcon name="arrow-left" /></VibeButton>
          <VibeSelect fieldId="earnings-period" variant="compact" hideLabel label={yearly ? "选择年份" : "选择月份"}
            value={start} options={options} onValueChange={move} />
          <VibeButton type="button" size="compact" shape="square" variant="text" disabled={next > currentDay}
            aria-label={yearly ? "下一年" : "下个月"} onClick={() => move(next)}><VibeIcon name="arrow-right" /></VibeButton>
        </div>
        <VibeButton type="button" variant="outline" size="compact" onClick={() => choose(currentDay)}>{yearly ? "今年" : "今天"}</VibeButton>
        <VibeSegmentedControl label="日历视图" value={yearly ? "year" : "month"}
          options={[{value:"month",label:"月"},{value:"year",label:"年"}]}
          onValueChange={next => choose(date,next === "year")} />
      </div>
    </header>
    {visible && !showFunds && summary.profit === null && detail.profit !== null &&
      <PeriodNotice result={summary} actions={props.actions} />}
    <div className="calendar-body">
      <div className="calendar-main">
        {!yearly && <div className="calendar-weeks">{weeks.map(week => <small key={week}>{week}</small>)}</div>}
        <div className="calendar-grid" data-year={yearly || undefined} key={periodKey + showFunds}>
          {cells.map(({first,last,selected,events,future,muted,value,period},i) => {
            const current = first <= currentDay && last >= currentDay;
            const contributions = events.some(row => row.kind === "deposit");
            const withdrawals = events.some(row => row.kind === "withdrawal");
            const legs = value && showFunds ? calendarFlows(value, contributions, withdrawals) : [];
            const amounts = !visible || !value ? "" : showFunds ?
              legs.map(leg => leg.label + (leg.amount == null ? "暂不可用" : periodAmount(leg.amount, value.currency, true))).join("，") || "无流水"
              : value.profit != null ? "收益" + periodAmount(value.profit, value.currency, true) : "";
            return <VibeButton key={first} variant="text" type="button" disabled={future}
              className="calendar-cell" aria-pressed={selected}
              aria-current={current ? "date" : undefined}
              aria-label={[(yearly ? first.slice(0,7) : first), amounts].filter(Boolean).join(" ")}
              data-outside={muted || undefined}
              style={i === 0 && !yearly ? {gridColumnStart:weekdays + 1} : undefined}
              onClick={() => choose(yearly ? period.end : first)}>
              <span>{i+1}{yearly ? " 月" : ""}{current && <small>{yearly ? "本月" : "今天"}</small>}
                {visible && !showFunds && <span className="cash-markers">{contributions && <i />}{withdrawals && <i data-out />}</span>}
              </span>
              {value && (showFunds ? <>
                {legs.map(leg => <PeriodValue key={leg.label} value={leg.amount} visible={visible} currency={value.currency}
                  calendarUnit={summary.currency} signed />)}
                {yearly && !legs.length && <span className="earnings-unavailable">—</span>}
              </> : <>
                <PeriodValue value={value.profit} visible={visible} currency={value.currency} calendarUnit={summary.currency} signed
                  scheme={scheme} empty={current ? "待更新" : "—"} />
                {yearly && value.returnRatio != null && <small>
                  <PeriodValue value={value.returnRatio} visible={visible} signed />
                </small>}
              </>)}
            </VibeButton>;
          })}
        </div>
      </div>
      <CalendarDetail {...props} date={date} result={detail} flows={flows} yearly={yearly}
        interval={!!interval} showFunds={showFunds} selectMonth={() => choose(date,false)} />
    </div>
    {yearly && <section className="year-comparison">
      <VibeButton variant="text" type="button" aria-expanded={compare} onClick={() => setCompare(!compare)}>
        年度对比 <VibeIcon name="chevron" /></VibeButton>
      {compare && <div className="slim-table-wrap slim-enter"><table className="slim-table">
        <thead><tr><th>年份</th><th>{showFunds ? "入金" : "投资收益"}</th><th>{showFunds ? "出金" : "收益率"}</th><th>净流入</th><th>期末资产</th></tr></thead>
        <tbody>{options.filter(row => row.value.slice(0,4) >= firstDay.slice(0,4)).map(row => {
          const period = calendarPeriod(row.value,limit(row.value.slice(0,4) + "-12-31"));
          const value = read(period);
          const since = value.displayStart > firstDay ? value.displayStart : firstDay;
          const partialStart = since > row.value && since <= period.end;
          const partialEnd = period.end.slice(5) !== "12-31";
          return <tr key={row.value} data-selected={row.value === start || undefined} onClick={() => move(row.value)}>
            <td><VibeButton type="button" size="compact" variant="text" aria-current={row.value === start ? "date" : undefined}>
              {row.label}
              {partialStart && <small>自 {since.slice(5)} 起</small>}
              {partialEnd && <small>截至 {period.end.slice(5)}</small>}
            </VibeButton></td>
            {showFunds ? <>
              <td><PeriodValue currency={value.currency} value={value.incoming} visible={visible} /></td>
              <td><PeriodValue currency={value.currency} value={withdrawalMagnitude(value.outgoing)} visible={visible} /></td>
            </> : <>
              <td><PeriodValue currency={value.currency} value={value.profit} visible={visible} scheme={scheme} /></td>
              <td><PeriodValue value={value.returnRatio} visible={visible} scheme={scheme} /></td>
            </>}
            <td><PeriodValue currency={value.currency} value={value.net} visible={visible} signed /></td>
            <td><PeriodValue currency={value.currency} value={value.total} visible={visible} /></td>
          </tr>;
        })}</tbody></table></div>}
    </section>}
  </section>;
}
