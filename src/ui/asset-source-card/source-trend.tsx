"use client";

import { useTrendSelection, dateSpan } from "../asset-trend/selection";
import { decimalSubtract } from "@/domain/decimal";
import { signedAmount } from "../signed-amount";
import { AssetFinancialValue } from "../asset-financial-value";
import { VibeButton } from "../vibe/vibe-button";
import { VibeSegmentedControl } from "@/ui/vibe/vibe-segmented-control";
import { useTablePagination, VibeTablePagination } from "../vibe/vibe-table-pagination";
import { useLayoutEffect, useMemo, useState, type ReactNode } from "react";

import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import type { ReportingCurrency } from "@/domain/valuation";
import { AssetTrendPanel, type AssetTrendRange } from "@/ui/asset-trend-panel";
import { rangeDays } from "@/domain/investment-performance-trend";
import type { SourceTrendFunding } from "@/domain/source-trend-funding";
import type { SourceTrendEntry } from "@/domain/daily-trend-observations";
import { assetSourceTrendModel, indexSourceTrend } from "./source-trend-model";
import type { AssetSourceView } from "./types";

export type AccountTrendState = Pick<AssetTrendRange, "preset" | "customRange"> & {
  selection?: { day: string; from?: string };
};

export type RecordInteraction = {
  selectedDay?: string;
  hoverDay?: string;
  select(day: string): void;
  setHoverDay(day?: string): void;
};

export function AssetSourceTrend({
  source,
  account,
  history,
  funding,
  historyPending,
  historyStatus,
  historyNotice,
  reportingCurrency,
  range,
  showSensitiveInfo,
  formatAmount,
}: {
  source: AssetSourceView;
  account?: {
    heading: ReactNode;
    trend?: AccountTrendState;
    onTrendChange(next: AccountTrendState): void;
    count: number;
    updated?: string;
    updateLabel: string;
    latest?: string;
    conversion?: ReactNode;
    share?: string;
    records?: (interaction: RecordInteraction) => ReactNode;
    holdings?: ReactNode;
  };
  history: SourceTrendEntry[];
  funding?: SourceTrendFunding[];
  historyPending?: boolean;
  historyStatus?: ReactNode;
  historyNotice?: ReactNode;
  reportingCurrency: ReportingCurrency;
  range: AssetTrendRange;
  showSensitiveInfo: boolean;
  formatAmount: (value: string) => string;
}) {
  const { currentDay, firstDay: firstBalance, preset, customRange } = range;
  const firstDay = [firstBalance, funding?.[0]?.day].filter(day => day !== undefined).sort()[0];
  const chartRange = { ...range, firstDay };
  const { trendHistory, manualRecords } = source;
  const isManual = source.kind === "manual";
  const trendCurrency = trendHistory?.currency ?? reportingCurrency;
  const index = useMemo(() => indexSourceTrend(history, isManual ? manualRecords ?? [] : null, trendHistory),
    [history, isManual, manualRecords, trendHistory]);
  const { points, notice, emptyMessage } = useMemo(() => assetSourceTrendModel(
    index, trendCurrency, rangeDays(preset, currentDay, firstDay, customRange), funding,
  ), [index, trendCurrency, preset, currentDay, firstDay, customRange, funding]);
  const records = points.filter(point => point.observed && point.status === "complete" && point.amount != null);
  const selection = useTrendSelection(records.map(point => point.day), chartRange, isManual || !account ? "all" : "1m", account?.trend?.selection);
  const end = selection.selectedDay ?? customRange?.endDay ?? records.at(-1)?.day;
  const single = selection.from ? undefined : selection.selectedDay;
  const first = selection.from ?? (single ? records.findLast(row => row.day < single)?.day : customRange?.startDay ?? records[0]?.day);
  const balance = records.find(point => point.day === end)?.amount;
  const initial = records.find(point => point.day === first)?.amount;
  const { hoverDay, setHoverDay } = selection;
  const [view, setView] = useState<"holdings" | "records">("holdings");
  useLayoutEffect(() => {
    if (!account) return;
    account.onTrendChange({ preset, customRange,
      selection: historyStatus || historyPending ? account.trend?.selection :
        selection.selectedDay ? { day: selection.selectedDay, from: selection.from } : undefined });
  });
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
  const coverageNotice = !historyStatus && !historyPending && showSensitiveInfo && notice && points.some(point => point.amount !== null) &&
    <p className="trend-note">{notice}</p>;
  const chart = <section
      className="asset-trend source-trend"
      data-testid={`asset-source-trend-${source.id}`}
    >
      <AssetTrendPanel
        title={isManual && !account ? "手动记录 · 余额走势" : "余额走势"}
        {...selection.chart}
        range={{ ...selection.chart.range, pending: historyPending || selection.chart.range.pending }}
        chartStatus={historyStatus}
        chartLoading={historyPending}
        fundingOnAxis
        onHoverDay={setHoverDay}
        selectionSummary={!account && <div className="trend-readout">{readout}{selection.controls}</div>}
        expandedDetails={account && readout}
        chartHeight={account ? 240 : undefined}
        entranceKey={`balance:${source.id}`}
        animateCurrencyChange
        showLineGlow={false}
        ariaLabel={`${assetSourceDisplayName(source)}来源总额趋势`}
        currency={trendCurrency}
        formatAmount={formatAmount}
        isSensitiveHidden={!showSensitiveInfo}
        lineType={isManual ? "stepAfter" : undefined}
        points={points}
        emptyMessage={emptyMessage ?? (firstDay ? "所选区间无可用趋势" : isManual ? "等待首条记录" : "暂无余额历史")}
        variant="source"
      />
      {account ? <div className="trend-note account-trend-notice">{historyNotice}{coverageNotice}</div> : coverageNotice}
    </section>;
  return <>
    {account && <>
      <div className="ledger-heading">{account.heading}</div>
      {!historyStatus && selection.controls}
      <div className="account-metrics holding-metrics">
        <article><span>{historical ? "历史余额" : "账户余额"}</span><div>{display(primary)}</div>
          {!historical && account.conversion}
          {historical && <small>{end}</small>}
        </article>
        {!historical && <article><span>占总资产</span><div><AssetFinancialValue>{showSensitiveInfo ? account.share ?? "—" : "••••••"}</AssetFinancialValue></div></article>}
        <article><span>{isManual ? "记录数量" : "持仓数量"}</span><div><AssetFinancialValue unit={isManual ? "笔" : "项"}>{showSensitiveInfo ? account.count : "••••••"}</AssetFinancialValue></div></article>
        {isManual && !historical ?
          <article><span>{account.updateLabel}</span><div className="slim-quantity">{account.updated ?? "—"}</div></article> :
          <article><span>{single ? "较上次变化" : "区间变动"}</span>
            <div className="account-trend-change">{historyStatus || historyPending ? "—" : display(delta, true)}</div>
            <small className="account-trend-range">{historyStatus || historyPending ? account.updated ? `${account.updateLabel} ${account.updated}` : "—" :
              first && end ? dateSpan(first, end) : "需两条完整记录"}</small>
        </article>}
      </div>
    </>}
    {account?.records ?
      <div className="manual-detail">{chart}{account.records(interaction)}</div> : chart}
    {account?.holdings && <>
      <VibeSegmentedControl<typeof view>
        label="账户明细"
        value={view}
        onValueChange={setView}
        options={[{ value: "holdings", label: "当前持仓" }, { value: "records", label: "余额记录" }]}
      />
      {view === "holdings" ? account.holdings : !historyStatus && !historyPending && <BalanceRecords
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
