"use client";

import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import type { DailyAssetSourceSnapshot } from "@/domain/asset-history";
import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import type { WorkbenchSource } from "@/domain/asset-sources";
import type { SourceTrendEntry } from "@/domain/daily-trend-observations";
import { decimalCompare } from "@/domain/decimal";
import { indexManualRecords, type ManualAssetRecord } from "@/domain/manual-asset-records";
import type { PortfolioData } from "@/server/portfolio";
import { buildTotalValuation, compareNullableDecimalDescending } from "@/domain/valuation";
import { AssetFinancialValue } from "./asset-financial-value";
import { createHoldingSearch } from "./asset-holding-display";
import { formatAssetAmount } from "./asset-price-display";
import { AssetGlobalRefreshControl } from "./asset-refresh-controls";
import { AddSourceLink, PortfolioToolbar } from "./assets-header";
import { useHoldingsNavigation } from "./holdings/navigation";
import { categoryOf, groupPositions, positionsFor, share, sumKnown, type SourceCategory } from "./holdings/model";
import { CategoryStrip, SourceSelector } from "./holdings/source-selector";
import { HoldingsTable, PositionAmount, useHoldingsTable } from "./holdings/table";
import { PortfolioRealtimeNotice } from "./longbridge-realtime-notice";
import { usePortfolioNavigation } from "./portfolio-navigation-context";
import { accountHref, portfolioReturn } from "./portfolio-navigation";
import type { ProfitColorScheme } from "./profit-color-scheme";
import { SourceSymbol } from "./source-symbol";
import { VibeButton, VibeLink } from "./vibe/vibe-button";
import { VibeSearchField } from "./vibe/vibe-field";
import { VibeIcon } from "./vibe/vibe-icon";
import { VibeLiveCounter } from "./vibe/vibe-live-counter";
import { useWorkbenchDisplayPreferences } from "./workbench-display-preferences";

const AccountView = dynamic(() => import("./holdings/account-view").then(module => module.AccountView));
const PositionView = dynamic(() => import("./holdings/position-view").then(module => module.PositionView));

type AssetsProps = {
  currentDay: string;
  liveSources: WorkbenchSource[];
  members: PortfolioData["members"];
  bookHistory: PortfolioData["bookHistory"];
  manualRecords: ManualAssetRecord[];
  sources: WorkbenchSource[];
  profitColorScheme: ProfitColorScheme;
};

function ReturnLink({ href }: {href: string}) {
  const navigate = usePortfolioNavigation();
  const {pathname, searchParams} = new URL(href, "https://localhost");
  const label = pathname === "/settings" ? "数据检查"
    : pathname === "/performance" ? searchParams.get("view") === "records" ? "每日记录" : "收益分析"
    : pathname === "/assets" ? searchParams.has("day") ? "历史资产" : "资产"
    : "总览";
  return <VibeLink href={href} variant="text" size="compact" onNavigate={event => {
    if (navigate?.(href)) event.preventDefault();
  }}><VibeIcon name="arrow-left" />{label}</VibeLink>;
}

export function HistoricalAccount({ day, source, archived, fallback, manualRecords }: {
  day: string;
  source?: WorkbenchSource;
  archived?: DailyAssetSourceSnapshot;
  fallback?: SourceTrendEntry;
  manualRecords: ManualAssetRecord[];
}) {
  const params = useSearchParams();
  const id = params.get("source") ?? "";
  const from = portfolioReturn(params.get("from"), "/assets");
  const { showSensitiveInfo: visible, currency } = useWorkbenchDisplayPreferences();
  const manual = source?.kind === "manual" ? indexManualRecords(manualRecords).get(id)?.(day) : null;
  const exact = archived ?? fallback;
  const amount = exact?.total[currency] ?? manual?.amount;
  const unit = exact?.total[currency] != null ? currency : manual?.currency ?? currency;
  const name = archived?.label || (source && assetSourceDisplayName(source));
  return <section className="slim-section slim-enter">
    <PortfolioToolbar />
    <div className="slim-row"><ReturnLink href={from} />
      {source && <VibeLink variant="outline" href={accountHref(id, "/assets?" + params.toString())}>查看当前资产</VibeLink>}
    </div>
    <h1>{source && <SourceSymbol source={source} />}{name ?? "历史资产"}</h1>
    <div className="slim-total slim-stats"><small>{day} · 历史余额{exact?.status === "expired" ? "（沿用上次同步）" : exact?.status === "incomplete" ? "（不完整）" : ""}</small>
      <div><PositionAmount visible={visible} value={amount ?? null} unit={unit} /></div></div>
    <p className="trend-note">{amount == null ? "这一天没有可用的余额记录。" :
      manual ? `采用 ${manual.day} 记录的手工余额。` : "当日快照仅保存来源余额，未保存逐项持仓。"}</p>
  </section>;
}

export function AssetsHoldingsWorkspace(props: AssetsProps) {
  const params = useSearchParams();
  const scope = new URLSearchParams(params);
  scope.delete("detail");
  return <CurrentAssets key={scope.toString()} {...props} />;
}

function CurrentAssets({ sources, manualRecords, members, bookHistory, liveSources, profitColorScheme: scheme, currentDay }: AssetsProps) {
  const params = useSearchParams();
  const nav = useHoldingsNavigation();
  const { view, saved, back } = nav;
  const from = portfolioReturn(params.get("from"), "/assets");
  const { showSensitiveInfo: visible, currency } = useWorkbenchDisplayPreferences();
  const [selected, setSelected] = useState<string[]>(saved?.selected ?? []);
  const [category, setCategory] = useState<SourceCategory | null>(saved?.category ?? null);
  const [query, setQuery] = useState(saved?.query ?? params.get("query") ?? "");
  const [accountQuery, setAccountQuery] = useState(saved?.accountQuery ?? "");
  const [small, setSmall] = useState(saved?.small ?? false);
  const [ascending, setAscending] = useState(saved?.ascending ?? false);
  const [picker, setPicker] = useState(!view && params.get("picker") === "open");
  const source = liveSources.find(row => row.id === view?.source);
  const portfolio = useMemo(() => buildTotalValuation(liveSources, currency, "source"), [liveSources, currency]);
  const totals = new Map(portfolio.groups.map(row => [row.key, row.amount]));
  const accounts = visible ? [...liveSources].sort((a,b) => compareNullableDecimalDescending(totals.get(a.id) ?? null, totals.get(b.id) ?? null)) : liveSources;
  const positions = useMemo(() => positionsFor(liveSources, manualRecords, currentDay, currency),
    [liveSources, manualRecords, currentDay, currency]);
  const validSelection = selected.filter(id => liveSources.some(row => row.id === id));
  if (validSelection.length !== selected.length) setSelected(validSelection);
  const base = selected.length ? liveSources.filter(row => selected.includes(row.id)) : liveSources;
  if (category && !base.some(row => categoryOf(row) === category)) setCategory(null);
  const eligible = category ? base.filter(row => categoryOf(row) === category) : base;
  const distribution = selected.length ? buildTotalValuation(base, currency, "source", liveSources) : portfolio;
  const filtered = category ? buildTotalValuation(eligible, currency, "source", liveSources) : distribution;
  const scope = source ? [source] : eligible;
  const ids = new Set(scope.map(row => row.id));
  const search = source ? accountQuery : query;
  const match = createHoldingSearch(search);
  const subset = positions.filter(row => ids.has(row.source.id) && match(row.holding, row.source));
  const groups = groupPositions(subset).filter(row => source || !visible || !small ||
    row.value === null || decimalCompare(row.value.replace(/^-/, ""), "10") >= 0);
  if (visible) groups.sort((a, b) => ascending && a.value !== null && b.value !== null
    ? decimalCompare(a.value, b.value)
    : compareNullableDecimalDescending(a.value, b.value));
  const position = groups.find(row => row.key === view?.position);
  const matching = !!query.trim() || (visible && small);
  const total = matching ? sumKnown(groups.map(row => row.value)) : filtered.missingConversion ? null : filtered.amount;
  const basis = filtered.incomplete || filtered.missingConversion ? null : filtered.amount;
  const tableScope = JSON.stringify([source?.id,selected,category,search,small,visible,ascending]);
  const mainTable = useHoldingsTable(source ? null : groups, tableScope, saved?.list);
  const accountTable = useHoldingsTable(source ? groups : null, tableScope, saved?.account);
  function filters() {
    return {
      selected, category, query, small, ascending, accountQuery,
      list: source && saved ? saved.list : mainTable.bookmark, account: accountTable.bookmark,
    };
  }
  function onSource(id: string, replace = false) {
    if (view?.position && nav.parent?.source === id) return back();
    setPicker(false);
    if (source?.id !== id) setAccountQuery("");
    nav.navigate({source: id}, {...filters(), accountQuery: source?.id === id ? accountQuery : ""}, replace);
  }
  function onPosition(key: string) {
    nav.navigate({source: source?.id, position: key}, filters(), !!view?.position);
  }
  const common = { currency, visible, scheme, groups, onPosition, onSource };
  const table = <div className="slim-section">
    <header className="slim-row">
      {!source && <h2>持仓</h2>}
      <div className="slim-actions">
        <VibeSearchField label="搜索持仓" hideLabel fieldId="assets-holding-query"
          placeholder={source ? "搜索持仓" : "搜索代码、名称或来源"} value={search} onValueChange={source ? setAccountQuery : setQuery} />
        {!source && visible && <VibeButton type="button" variant="outline" aria-pressed={small}
          title={`隐藏市值低于 10 ${currency} 的持仓`} onClick={() => setSmall(!small)}>
          {small && <VibeIcon name="check" />}隐藏小额
        </VibeButton>}
      </div>
    </header>
    <HoldingsTable {...common} total={basis} account={!!source} ascending={ascending} onSort={() => setAscending(!ascending)}
      table={source ? accountTable : mainTable} />
  </div>;
  const heading = <div className="slim-row">
    {nav.direct ? <ReturnLink href={from}/> :
      <VibeButton type="button" variant="text" size="compact" onClick={back}>
        <VibeIcon name="arrow-left" />{nav.parent ? nav.parent.position ? "持仓详情" : "来源详情" : "资产"}
      </VibeButton>}
    {source && !view?.position && <VibeLink href={`/asset-sources/${encodeURIComponent(source.id)}?view=manage&returnTo=${encodeURIComponent("/assets?" + params.toString())}`}
      variant="outline"><VibeIcon name="sliders" />来源设置</VibeLink>}
  </div>;
  return <section data-testid="assets-holdings-workspace" className="slim-section slim-assets">
    <PortfolioToolbar />
    {view ? <>
      {heading}
      {position ? <PositionView {...common} group={position} back={back} /> :
        !source || view.position ? <p className="slim-empty">当前快照中没有这项资产。</p> :
        <AccountView source={source} sources={accounts} snapshot={sources} manualRecords={manualRecords}
          members={members} trendHistory={bookHistory[source.id]} visible={visible} currency={currency} scheme={scheme} currentDay={currentDay}
          onSource={id => onSource(id,true)} total={totals.get(source.id)}
          onSymbol={symbol => {
            const group = groups.find(row => row.holding?.symbol === symbol &&
              row.parts.some(part => part.source.id === source.id));
            if (group) onPosition(group.key);
          }}
          share={visible && !portfolio.incomplete && !portfolio.missingConversion ? share(totals.get(source.id) ?? null, portfolio.amount)?.label : undefined}>
          {table}
        </AccountView>}
    </> : <>
      <header className="slim-row slim-header"><h1>资产</h1>
        <div className="slim-actions">
          <SourceSelector sources={accounts} selected={selected} totals={totals} visible={visible}
            initialOpen={picker} onVisit={onSource} onChange={ids => { setSelected(ids); setCategory(null); }} />
          <AddSourceLink />
        </div>
      </header>
      <div className="slim-row slim-stats">
        <div className="slim-total">
          <div className="slim-actions"><small>{matching ? "匹配市值" : selected.length || category ? "筛选合计" : "资产总额"} · {currency}
            {(!matching && filtered.incomplete) && "（估值不完整）"}</small>
            <AssetGlobalRefreshControl sources={eligible} currentDay={currentDay} onSource={onSource} hideSourceNames={!visible} />
          </div>
          <div><AssetFinancialValue>{!visible ? "••••••" : total == null ? "—" :
            <VibeLiveCounter value={formatAssetAmount(total)} animate transition={{key:currency + total,durationMs:600}} />}</AssetFinancialValue></div>
        </div>
        <CategoryStrip sources={base} selected={category} onChange={setCategory} valuation={distribution} visible={visible} />
      </div>
      <PortfolioRealtimeNotice />
      {liveSources.length ? table : <p className="slim-empty">新增来源后，可以在这里查看持仓。</p>}
    </>}
  </section>;
}
