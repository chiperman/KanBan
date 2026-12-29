"use client";

import { useTrendSelection, dateSpan } from "../asset-trend/selection";
import { decimalSubtract } from "@/domain/decimal";
import { signedAmount } from "../signed-amount";
import { AssetFinancialValue } from "../asset-financial-value";
import { VibeButton } from "../vibe/vibe-button";
import { VibeSegmentedControl } from "@/ui/vibe/vibe-segmented-control";
import { useTablePagination, VibeTablePagination } from "../vibe/vibe-table-pagination";
import { useMemo, useState, type ReactNode } from "react";

import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import type { ReportingCurrency } from "@/domain/valuation";
import { AssetTrendPanel, type AssetTrendRange } from "@/ui/asset-trend-panel";
import { rangeDays } from "@/domain/investment-performance-trend";
import type { SourceTrendEntry } from "@/domain/daily-trend-observations";
import type { LongbridgeTradeDaySummary } from "@/domain/longbridge-trades";
import { assetSourceTrendModel, indexSourceTrend } from "./source-trend-model";
import type { AssetSourceView } from "./types";

export type RecordInteraction = {
  selectedDay?: string;
  hoverDay?: string;
  select(day: string): void;
  setHoverDay(day?: string): void;
};

export type AccountTradeView = {
  days: LongbridgeTradeDaySummary[];
  status?: ReactNode;
  render(options: { day?: string; onDayChange(day?: string): void }): ReactNode;
};

export function AssetSourceTrend({
  source,
  account,
  history,
  historyStatus,
  reportingCurrency,
  range,
  showSensitiveInfo,
  formatAmount,
}: {
  source: AssetSourceView;
  account?: {
    heading: ReactNode;
    latest?: string;
    conversion?: ReactNode;
    share?: string;
    records?: (interaction: RecordInteraction) => ReactNode;
    holdings?: ReactNode;
    trades?: AccountTradeView;
  };
  history: SourceTrendEntry[];
  historyStatus?: ReactNode;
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
  const tradeDays = account?.trades?.days;
  const tradeByDay = useMemo(() => new Map((tradeDays ?? []).map(day => [day.day, day])), [tradeDays]);
  const displayPoints = useMemo(() => showSensitiveInfo && tradeDays?.length
    ? points.map((point) => {
      const tradeSummary = tradeByDay.get(point.day);
      return tradeSummary ? { ...point, tradeSummary } : point;
    })
    : points, [points, showSensitiveInfo, tradeByDay, tradeDays?.length]);
  const records = points.filter(point => point.observed && point.status === "complete" && point.amount != null);
  const selection = useTrendSelection(records.map(point => point.day), range, isManual || !account ? "all" : "1m");
  const end = selection.selectedDay ?? customRange?.endDay ?? records.at(-1)?.day;
  const single = selection.from ? undefined : selection.selectedDay;
  const first = selection.from ?? (single ? records.findLast(row => row.day < single)?.day : customRange?.startDay ?? records[0]?.day);
  const balance = records.find(point => point.day === end)?.amount;
  const initial = records.find(point => point.day === first)?.amount;
  const { hoverDay, setHoverDay } = selection;
  const [view, setView] = useState<"holdings" | "trades" | "records">("holdings");
  const [tradeDay, setTradeDay] = useState<string>();
  const historical = !!(selection.selectedDay || customRange);
  const primary = historical || !account ? balance : account.latest;
  const delta = balance != null && initial != null && first !== end ? decimalSubtract(balance, initial) : null;
  const interaction = {
    selectedDay: selection.selectedDay ?? customRange?.endDay, hoverDay, setHoverDay,
    select(day: string) {
      if (isManual && (day < points[0]?.day || day > points.at(-1)!.day) &&
          manualRecords?.some(record => record.day === day && record.currency === trendCurrency)) {
        range.onChange("custom", { startDay: day, endDay: day });
        selection.reset();
      } else selection.select(day);
    },
  };
  const display = (value: string | null | undefined, signed = false) =>
    value == null ? (signed ? "暂不可比" : "暂无完整余额") :
      <AssetFinancialValue unit={trendCurrency}>{!showSensitiveInfo ? "••••••" :
        signed ? signedAmount(value, formatAmount) : formatAmount(value)}</AssetFinancialValue>;
  const readout = <div className="trend-readout">
    {end && <span>{first ? dateSpan(first, end) : end}</span>}
    {display(balance)}
    {delta != null && <span>变动 {display(delta, true)}</span>}
  </div>;
  const selectedTradeDay = showSensitiveInfo && end ? tradeByDay.get(end) : undefined;
  const details = [
    ...(account?.holdings ? [{ value: "holdings" as const, label: "当前持仓" }] : []),
    ...(account?.trades ? [{ value: "trades" as const, label: "交易记录" }] : []),
    ...(account?.holdings ? [{ value: "records" as const, label: "余额记录" }] : []),
  ];
  const detailView = details.some(option => option.value === view) ? view : details[0]?.value;
  return <>
    {account && <>
      <div className="ledger-heading">{account.heading}{!historyStatus && selection.controls}</div>
      <div className="account-metrics">
        <article><span>{historical ? "历史余额" : "账户余额"}</span><div>{display(primary)}</div>
          {!historical && account.conversion}
          {historical && <small>{end}</small>}
        </article>
        {!historyStatus && <article><span>{single ? "较上次变化" : "区间变动"}</span><div>{display(delta, true)}</div>
          <small>{first && end ? dateSpan(first, end) : "需两条完整记录"}</small>
        </article>}
        {!historical && account.share && <article><span>资产占比</span><div><AssetFinancialValue>{account.share}</AssetFinancialValue></div></article>}
      </div>
    </>}
    <section
      className="asset-trend source-trend"
      data-testid={`asset-source-trend-${source.id}`}
    >
      {historyStatus ?? <AssetTrendPanel
        title={isManual && !account ? "手动记录 · 余额走势" : "余额走势"}
        {...selection.chart}
        onHoverDay={setHoverDay}
        selectionSummary={!account && <div className="trend-readout">{readout}{selection.controls}</div>}
        expandedDetails={account && readout}
        chartHeight={account ? 240 : undefined}
        animateCurrencyChange
        showLineGlow={false}
        ariaLabel={`${assetSourceDisplayName(source)}来源总额趋势`}
        currency={trendCurrency}
        formatAmount={formatAmount}
        isSensitiveHidden={!showSensitiveInfo}
        lineType={isManual ? "stepAfter" : undefined}
        points={displayPoints}
        emptyMessage={emptyMessage ?? (firstDay ? "所选区间无可用趋势" : isManual ? "等待首条记录" : "等待首次同步")}
        variant="source"
      />}
      {!historyStatus && showSensitiveInfo && notice ? (
        <p className="trend-note">{notice}</p>
      ) : null}
    </section>
    {account?.trades?.status}
    {selectedTradeDay && detailView !== "trades" && !isManual ? <div className="trade-day-summary">
      <span>{end} · 成交 {selectedTradeDay.count} 笔{selectedTradeDay.buyCount || selectedTradeDay.sellCount
        ? `（买入 ${selectedTradeDay.buyCount} · 卖出 ${selectedTradeDay.sellCount}${selectedTradeDay.count > selectedTradeDay.buyCount + selectedTradeDay.sellCount ? " · 方向未知 " + (selectedTradeDay.count - selectedTradeDay.buyCount - selectedTradeDay.sellCount) : ""}）`
        : ""}</span>
      <VibeButton type="button" variant="text" size="compact" onClick={() => {
        setTradeDay(end);
        setView("trades");
      }}>查看当日成交</VibeButton>
    </div> : null}
    {account?.records?.(interaction)}
    {details.length > 0 && <>
      <VibeSegmentedControl<typeof view>
        label="账户明细"
        value={detailView ?? "holdings"}
        onValueChange={setView}
        options={details}
      />
      {detailView === "holdings" ? account?.holdings :
        detailView === "trades" && account?.trades ? account.trades.render({
          day: tradeDay,
          onDayChange: setTradeDay,
        }) : !historyStatus && <BalanceRecords
        rows={records.flatMap(row => row.amount == null ? [] : [{ day: row.day, amount: row.amount }]).reverse()}
        interaction={interaction} display={display} />}
    </>}
  </>;
}

function BalanceRecords({ rows, interaction, display }: {
  rows: { day: string; amount: string }[];
  interaction: RecordInteraction;
  display(value: string, signed?: boolean): ReactNode;
}) {
  const { selectedDay, hoverDay, select, setHoverDay } = interaction;
  const page = useTablePagination(rows, [rows[0]?.day, rows.at(-1)?.day, selectedDay].join("/"),
    rows.findIndex(row => row.day === selectedDay));
  if (!rows.length) return <p className="trend-note">区间内没有完整余额记录，请扩大日期范围。</p>;
  return <section className="portfolio-returns" aria-label="余额记录" {...page.listProps}>
    <table>
      <thead><tr><th>日期</th><th>余额</th><th>较上次变化</th></tr></thead>
      <tbody>{page.visibleItems.map(row => {
        const prior = rows[rows.indexOf(row) + 1];
        return <tr key={row.day} data-selected={row.day === (hoverDay ?? selectedDay) || undefined}
          onMouseMove={() => setHoverDay(row.day)} onMouseLeave={() => setHoverDay()}
          onClick={() => select(row.day)}>
          <td><VibeButton type="button" variant="text" size="compact">{row.day}</VibeButton></td>
          <td>{display(row.amount)}</td>
          <td>{prior ? display(decimalSubtract(row.amount, prior.amount), true) : "—"}</td>
        </tr>;
      })}</tbody>
    </table>
    <VibeTablePagination label="余额记录分页" pagination={page.controls} />
  </section>;
}
