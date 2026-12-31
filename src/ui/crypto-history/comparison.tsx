"use client";

import { Fragment, useMemo, useState } from "react";
import {
  combinedCryptoHistory, cryptoBasisLabel, cryptoDifference, type CryptoHistoryDelta, type CryptoHistoryReview,
} from "@/domain/crypto-history";
import { decimalCompare, decimalSubtract, decimalToFixed } from "@/domain/decimal";
import { rangeDays } from "@/domain/investment-performance-trend";
import { isBookMemberOnDay } from "@/domain/source-investment-book";
import { formatAssetQuantity, formatAssetUnitPrice } from "@/ui/asset-price-display";
import { AssetTrendChart } from "@/ui/asset-trend-chart";
import type { AssetTrendChartPoint } from "@/ui/asset-trend/shared";
import { VibeButton } from "@/ui/vibe/vibe-button";
import { VibeSelect } from "@/ui/vibe/vibe-field";
import { VibeSegmentedControl } from "@/ui/vibe/vibe-segmented-control";
import { useTablePagination, VibeTablePagination } from "@/ui/vibe/vibe-table-pagination";
import { useTrendAppearance, useWorkbenchDisplayPreferences } from "@/ui/workbench-display-preferences";

const periods = [
  { value: "30", label: "30 天" }, { value: "90", label: "90 天" }, { value: "all", label: "全部" },
] as const;
const filters = [
  { value: "date", label: "按日期" }, { value: "gap", label: "差异最大" }, { value: "new", label: "新增日期" },
] as const;

function money(value: string | null, hidden: boolean, signed = false) {
  if (value === null) return "—";
  if (hidden) return "••••••";
  const positive = signed && decimalCompare(value, "0") > 0;
  const absolute = value.replace(/^-/, "");
  const rounded = decimalToFixed(absolute, 4);
  const [whole, fraction] = rounded.split(".");
  const formatted = decimalCompare(absolute, "0") !== 0 && decimalCompare(rounded, "0") === 0
    ? formatAssetUnitPrice(absolute, "crypto")
    : formatAssetQuantity(whole) + "." + fraction;
  return (value.startsWith("-") ? "−" : positive ? "+" : "") + formatted;
}

function basis(row: CryptoHistoryDelta, combined: boolean) {
  if (row.bookBasis) return row.bookBasis;
  if (row.basis === null) return row.reference ?? "无有效记录";
  if (!combined || row.basis === "official") return cryptoBasisLabel[row.basis];
  if (row.basis === "observed") return "含原采集";
  return "含" + cryptoBasisLabel[row.basis];
}

function reason(row: CryptoHistoryDelta, hidden: boolean) {
  if (hidden) return null;
  const text = [
    row.invalid && "原采集不完整、过期或跨日",
    row.candidate && row.candidateBasis && `未采用${cryptoBasisLabel[row.candidateBasis]} ${money(row.candidate, false)}`,
    row.candidate && row.after && `采用值减候选 ${money(decimalSubtract(row.after, row.candidate), false, true)}`,
    row.reportedUsd && `原表 ${money(row.reportedUsd, false)}`,
    row.reference,
  ].filter(Boolean).join(" · ");
  return text && <small>{text}</small>;
}

function ComparisonPlot({ rows, currentDay, beforeLabel, combined, onSelect, selectedDay }: {
  rows: CryptoHistoryDelta[]; currentDay: string; beforeLabel: string; combined: boolean;
  selectedDay?: string; onSelect(day: string): void;
}) {
  const { showSensitiveInfo } = useWorkbenchDisplayPreferences();
  const hidden = !showSensitiveInfo;
  const appearance = useTrendAppearance("linear");
  const [hover, setHover] = useState<string>();
  const { points, historicalSeries, index } = useMemo(() => {
    const index = new Map(rows.map(row => [row.day, row]));
    const days = rangeDays("all", rows.at(-1)!.day, rows[0].day);
    const series = (key: "before" | "after") => days.map((day): AssetTrendChartPoint => {
      const row = index.get(day);
      const amount = row?.[key] ?? null;
      return { day, amount, observed: amount !== null, status: amount === null || (key === "after" && row?.basis === "estimated") ? "incomplete" : "complete",
        ...(key === "after" && row && { historyLabel: basis(row, combined) }) };
    });
    return { points: series("after"), historicalSeries: { label: beforeLabel, points: series("before") }, index };
  }, [rows, beforeLabel, combined]);
  const day = hover ?? selectedDay ?? rows.at(-1)!.day;
  const active = index.get(day) ?? { day, before: null, after: null, basis: null };
  return <>
    <div className="ch-metrics">
      <div><span className="ch-after">采用金额</span><strong>{money(active.after, hidden)}</strong></div>
      <div><span className="ch-before">{beforeLabel}</span><strong>{money(active.before, hidden)}</strong></div>
      <div><span>差额</span><strong>{money(cryptoDifference(active), hidden, true)}</strong></div>
      <p>{active.day}<br />{basis(active, combined)}</p>
    </div>
    <AssetTrendChart entranceKey="import-comparison" reserveSpace ariaLabel="虚拟货币历史导入前后对比，单位美元" points={points}
      currency="USD" currentDay={currentDay} historicalSeries={historicalSeries}
      isSensitiveHidden={hidden} formatAmount={value => money(value, false)} chartHeight={262}
      onHoverDay={setHover} onSelectDay={day => { if (index.has(day)) onSelect(day); }} selectedDay={selectedDay}
      showLineGlow={false} {...appearance} />
  </>;
}

function DayTable({ rows, combined, series, beforeLabel, selected, chartDay, select }: {
  rows: CryptoHistoryDelta[]; combined: boolean; series: CryptoHistoryReview["series"]; beforeLabel: string;
  selected?: string; chartDay?: string; select(day?: string): void;
}) {
  const hidden = !useWorkbenchDisplayPreferences().showSensitiveInfo;
  const [filter, setOrder] = useState<(typeof filters)[number]["value"]>("date");
  const order = hidden ? "date" : filter;
  const sorted = useMemo(() => {
    const recent = rows.slice().reverse();
    if (order === "new") return recent.filter(row => row.before === null && row.after !== null);
    if (order !== "gap") return recent;
    return recent.flatMap(row => {
      const diff = cryptoDifference(row);
      return diff === null ? [] : [{ row, amount: diff.replace(/^-/, "") }];
    }).sort((a, b) => decimalCompare(b.amount, a.amount)).map(item => item.row);
  }, [rows, order]);
  const table = useTablePagination(sorted, order + (chartDay ?? ""), sorted.findIndex(row => row.day === selected), 15);
  const details = (day: string) => series.filter(source => isBookMemberOnDay(source.member, day))
    .map(source => ({ source, row: source.days.find(row => row.day === day) }));
  return <section className="ch-table" {...table.listProps}>
    <div className="ch-toolbar">
      <h2>每日明细</h2>
      <VibeSelect<typeof order> label="明细顺序" fieldId="ch-filter" hideLabel variant="compact"
        value={order} disabled={hidden} options={filters} onValueChange={setOrder} />
    </div>
    <div className="ch-scroll">
      <table>
        <thead><tr><th>日期</th><th>{beforeLabel}</th><th>采用金额</th><th>差额</th><th>依据</th></tr></thead>
        <tbody>{table.visibleItems.map(row => {
          const expanded = selected === row.day;
          return <Fragment key={row.day}>
            <tr data-selected={expanded || undefined}>
              <th scope="row"><VibeButton variant="text" size="compact" aria-expanded={expanded}
                onClick={() => select(expanded ? undefined : row.day)}>{row.day}</VibeButton></th>
              <td>{money(row.before, hidden)}</td>
              <td>{money(row.after, hidden)}</td>
              <td>{money(cryptoDifference(row), hidden, true)}</td>
              <td>{basis(row, combined)}</td>
            </tr>
            {expanded && (combined ? details(row.day).map(({ source, row: part }) =>
              <tr key={source.sourceId} className="ch-part">
                <th scope="row">{source.label}</th>
                <td>{money(part?.before ?? null, hidden)}</td>
                <td>{money(part?.after ?? null, hidden)}</td>
                <td>{money(part ? cryptoDifference(part) : null, hidden, true)}</td>
                <td>{!source.member.confirmed ? "范围待确认" : part
                  ? <>{basis(part, false)}{reason(part, hidden)}</> : "缺少当日记录"}</td>
              </tr>) : <tr className="ch-part"><td colSpan={5}>{hidden ? "已隐藏依据" :
                reason(row, false) || "当日有效采集，保留原值"}</td></tr>)}
          </Fragment>;
        })}</tbody>
      </table>
    </div>
    {!sorted.length && <p>这个范围没有符合条件的记录。</p>}
    <VibeTablePagination label="历史明细分页" pagination={table.controls} />
  </section>;
}

export function CryptoComparison({ review, currentDay, preview }: {
  review: CryptoHistoryReview; currentDay: string; preview: boolean;
}) {
  const { showSensitiveInfo } = useWorkbenchDisplayPreferences();
  const [account, setAccount] = useState("all");
  const [period, setPeriod] = useState<(typeof periods)[number]["value"]>("all");
  const [selected, setSelected] = useState<string>();
  const [chartSelection, setChartSelection] = useState<string>();
  const series = useMemo(() => showSensitiveInfo ? review.series :
    review.series.map((source, i) => ({ ...source, label: `来源 ${i + 1}` })), [review.series, showSensitiveInfo]);
  const priorSources = useMemo(() => series.filter(source => source.days.some(row => row.before !== null)), [series]);
  const priorLabel = preview ? `导入前有记录的 ${priorSources.length} 项` : `有原采集的 ${priorSources.length} 项`;
  const hasSubset = priorSources.length > 1 && priorSources.length < series.length;
  const combined = account === "all" || account === "prior";
  const scope = account === "prior" ? priorSources : series;
  const options = [
    { value: "all", label: `全部 ${series.length} 个来源` },
    ...(hasSubset ? [{ value: "prior", label: priorLabel }] : []),
    ...series.map(source => ({ value: source.sourceId, label: source.label })),
  ];
  const all = useMemo(() => {
    if (account === "all") return review.totals;
    if (account === "prior") return combinedCryptoHistory(scope);
    return scope.find(s => s.sourceId === account)!.days;
  }, [scope, account, review.totals]);
  const rows = useMemo(() => {
    if (!all.length || period === "all") return all;
    const cutoff = Date.parse(all.at(-1)!.day) - (Number(period) - 1) * 86400000;
    return all.filter(row => Date.parse(row.day) >= cutoff);
  }, [period, all]);
  const prior = rows.filter(row => row.before !== null).length;
  const after = rows.filter(row => row.after !== null).length;
  const estimates = rows.filter(row => row.basis === "estimated").length;
  const partial = combined ? rows.length - after : 0;
  const beforeLabel = preview ? "导入前" : "原采集";
  return <>
    <section className="ch-plot">
      <div className="ch-toolbar">
        <VibeSelect fieldId="ch-source" variant="compact" label="账户范围" hideLabel options={options} value={account}
          onValueChange={id => { setAccount(id); setPeriod("all"); setSelected(undefined); }} />
        <VibeSegmentedControl label="查看区间" options={periods} value={period}
          onValueChange={value => { setPeriod(value); setSelected(undefined); }} />
      </div>
      {rows.length > 0 && <>
        <p className="ch-coverage">
          {rows[0].day} 至 {rows.at(-1)!.day} · 上海日末 · USD
          <span>{combined && !preview ? "原采集可合计" : beforeLabel} {prior} 天 · 采用 {after} 天{estimates > 0 && `，含 ${estimates} 天估算`}</span>
        </p>
        <ComparisonPlot key={account + period} rows={rows} currentDay={currentDay} beforeLabel={beforeLabel} combined={combined}
          selectedDay={selected} onSelect={day => { setSelected(day); setChartSelection(day); }} />
      </>}
      {!rows.length && <p>这个范围还没有可合计的历史，请选择单个来源查看。</p>}
      <p className="ch-note">{account === "all" && hasSubset && `切换到「${priorLabel}」可对比同一批来源的变化。`}
        {account === "all" && "按当天已加入的账户汇总。采用整账金额时，分项仅供核对。"}
        {account === "prior" && "按当日已纳入的所选来源合计，不含整账记录。"}
        {partial > 0 && `有 ${partial.toLocaleString("zh-CN")} 天数据不全，合计留空。`}
        选中日期查看依据，差额按未舍入金额计算。</p>
    </section>
    {!!rows.length && <DayTable key={account + period} chartDay={chartSelection} rows={rows} series={scope}
      combined={combined} beforeLabel={beforeLabel} selected={selected} select={setSelected} />}
  </>;
}
