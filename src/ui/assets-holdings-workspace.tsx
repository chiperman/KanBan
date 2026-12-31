"use client";

import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { useLayoutEffect, useMemo, useState } from "react";
import type { DailyAssetSourceSnapshot } from "@/domain/asset-history";
import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import type { WorkbenchSource } from "@/domain/asset-sources";
import type { SourceTrendEntry } from "@/domain/daily-trend-observations";
import { decimalCompare } from "@/domain/decimal";
import { indexManualRecords, type ManualAssetRecord } from "@/domain/manual-asset-records";
import type { PortfolioData } from "@/server/portfolio";
import { buildTotalValuation, compareNullableDecimalDescending } from "@/domain/valuation";
import { AssetFinancialValue, assetTotalTransition } from "./asset-financial-value";
import { createHoldingSearch } from "./asset-holding-display";
import { formatAssetAmount } from "./asset-price-display";
import { AssetGlobalRefreshControl } from "./asset-refresh-controls";
import { useTzzbConnection } from "./tzzb-connection";
import { TzzbAccounts, tzzbName } from "./tzzb-overview";
import { AddSourceLink } from "./assets-header";
import { AccountDirectory } from "./holdings/account-directory";
import { VibeSegmentedControl } from "./vibe/vibe-segmented-control";
import { useHoldingsNavigation } from "./holdings/navigation";
import { categoryOf, groupPositions, positionsFor, share, sumKnown, type SourceCategory } from "./holdings/model";
import { CategoryStrip, SourceSelector } from "./holdings/source-selector";
import { HoldingsTable, PositionAmount, useHoldingsTable } from "./holdings/table";
import { usePausedQuotes } from "./use-longbridge-realtime";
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
    : pathname === "/asset-sources" ? "来源管理"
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
  scope.delete("source");
  return <AssetsSession key={scope.toString()} {...props} />;
}

function AssetsSession(props: AssetsProps) {
  const nav = useHoldingsNavigation();
  const params = useSearchParams();
  return <CurrentAssets key={params.get("detail") ?? params.get("source")} nav={nav} {...props} />;
}

function CurrentAssets({ nav, sources, manualRecords, members, bookHistory, liveSources, profitColorScheme: scheme, currentDay }: AssetsProps & { nav: ReturnType<typeof useHoldingsNavigation> }) {
  const params = useSearchParams();
  const { frame, view, saved, back } = nav;
  const [mode, setMode] = useState(saved?.mode ?? "assets");
  const [directoryQuery, setDirectoryQuery] = useState(saved?.directoryQuery ?? "");
  const directory = !view && mode === "accounts";
  const from = portfolioReturn(params.get("from"), "/assets");
  const { showSensitiveInfo: visible, currency } = useWorkbenchDisplayPreferences();
  const [selected, setSelected] = useState<string[]>(saved?.selected ?? []);
  const [category, setCategory] = useState<SourceCategory | null>(saved?.category ?? null);
  const [query, setQuery] = useState(saved?.query ?? params.get("query") ?? "");
  const [accountQuery, setAccountQuery] = useState(saved?.accountQuery ?? "");
  const [small, setSmall] = useState(saved?.small ?? false);
  const [ascending, setAscending] = useState(saved?.ascending ?? false);
  const [picker, setPicker] = useState(!view && !saved && params.get("picker") === "open");
  const source = liveSources.find(row => row.id === view?.source);
  const portfolio = useMemo(() => buildTotalValuation(liveSources, currency, "source"), [liveSources, currency]);
  const totals = new Map(portfolio.groups.map(row => [row.key, row.amount]));
  const accounts = visible ? [...liveSources].sort((a,b) => compareNullableDecimalDescending(totals.get(a.id) ?? null, totals.get(b.id) ?? null)) : liveSources;
  const positions = useMemo(() => positionsFor(liveSources, manualRecords, currentDay, currency),
    [liveSources, manualRecords, currentDay, currency]);
  // Keep local read-only accounts out of the valuation, FX and history inputs.
  const connection = useTzzbConnection();
  const local = connection.state.phase === "connected" ? connection.state.status.assets?.accounts ?? [] : [];
  const options = local.map((account, index) => ({
    id: "tzzb:" + account.key,
    name: tzzbName + " · " + (visible && account.name || account.kind + " " + (index + 1)),
  }));
  const validSelection = selected.filter(id => liveSources.some(row => row.id === id) ||
    options.some(row => row.id === id) ||
    (id.startsWith("tzzb:") && connection.state.phase === "idle" && !connection.state.checked));
  if (validSelection.length !== selected.length) setSelected(validSelection);
  const base = useMemo(() => !directory && selected.length
    ? liveSources.filter(row => selected.includes(row.id)) : liveSources, [directory, selected, liveSources]);
  if (category && !base.some(row => categoryOf(row) === category)) setCategory(null);
  const eligible = useMemo(() => !directory && category
    ? base.filter(row => categoryOf(row) === category) : base, [directory, category, base]);
  // 账户和类型分别决定分布与占比分母，汇率仍取自整个组合。
  const distribution = useMemo(() => base === liveSources ? portfolio
    : buildTotalValuation(base, currency, "source", liveSources), [base, liveSources, portfolio, currency]);
  const filtered = useMemo(() => eligible === base ? distribution
    : buildTotalValuation(eligible, currency, "source", liveSources), [eligible, base, distribution, currency, liveSources]);
  const allGroups = useMemo(() => groupPositions(positions), [positions]);
  const scoped = useMemo(() => {
    if (source) return positions.filter(row => row.source.id === source.id);
    if (eligible === liveSources) return positions;
    const ids = new Set(eligible.map(row => row.id));
    return positions.filter(row => ids.has(row.source.id));
  }, [positions, source, eligible, liveSources]);
  const search = source ? accountQuery : query;
  const matched = useMemo(() => {
    const match = search.trim() ? createHoldingSearch(search) : null;
    const subset = match ? scoped.filter(row => match(row.holding, row.source)) : scoped;
    return subset.length === positions.length ? allGroups : groupPositions(subset);
  }, [scoped, search, positions, allGroups]);
  const groups = useMemo(() => {
    if (!visible) return matched;
    const rows = !source && small ? matched.filter(row =>
      row.value === null || decimalCompare(row.value.replace(/^-/, ""), "10") >= 0) : [...matched];
    return rows.sort((a, b) => ascending && a.value !== null && b.value !== null
      ? decimalCompare(a.value, b.value)
      : compareNullableDecimalDescending(a.value, b.value));
  }, [matched, visible, source, small, ascending]);
  const entry = (!view?.source || source) && groups.find(row => row.key === view?.position);
  const position = entry && allGroups.find(row => row.key === entry.key);
  const portfolioTotal = portfolio.incomplete || portfolio.missingConversion ? null : portfolio.amount;
  const context = [
    !source && selected.length && `已选 ${selected.length} 个账户`,
    !source && category, search.trim() && `搜索「${search.trim()}」`,
    !source && visible && small && "隐藏小额",
  ].filter(Boolean).join(" · ");
  const matching = !directory && (!!query.trim() || (visible && small));
  const total = matching ? sumKnown(groups.map(row => row.value)) : filtered.missingConversion ? null : filtered.amount;
  const basis = filtered.incomplete || filtered.missingConversion ? null : filtered.amount;
  const tableScope = JSON.stringify([source?.id,selected,category,search,small,visible,ascending]);
  const holdingsTable = useHoldingsTable(groups, tableScope, saved?.table);
  useLayoutEffect(() => {
    frame.filters = {
      mode, directoryQuery, selected, category, query, small, ascending, accountQuery,
      table: holdingsTable.bookmark,
    };
  });
  function onSource(id: string, replace = false) {
    setPicker(false);
    nav.navigate({ source: id }, replace);
  }
  function onPosition(key: string, id?: string) {
    nav.navigate({ source: source?.id, position: key, focus: id ? { kind: "account", id } : undefined }, !!view?.position);
  }
  const parentSource = accounts.find(row => row.id === nav.parent?.source);
  const parentName = nav.parent?.position ? allGroups.find(row => row.key === nav.parent?.position)?.label ?? "资产详情"
    : parentSource ? assetSourceDisplayName(parentSource) : "资产";
  const common = { currency, visible, scheme, groups, onPosition, onSource };
  const terms = (directory ? directoryQuery : query).toLowerCase().split(/\s+/).filter(Boolean);
  const localRows = local.flatMap((account, i) => {
    const { id, name } = options[i];
    if (!directory && selected.length && !selected.includes(id)) return [];
    const label = (name + " " + account.kind + " 证券 投资账本").toLowerCase();
    const remaining = terms.filter(word => !label.includes(word));
    if (!remaining.length) return [account];
    if (directory || !visible || !account.balance) return [];
    const holdings = account.balance.holdings?.filter(row => remaining.every(word =>
      [row.code, row.name].join(" ").toLowerCase().includes(word)));
    return holdings?.length ? [{ ...account, balance: { ...account.balance, holdings } }] : [];
  });
  const showLocal = !view && connection.state.phase !== "idle" &&
    (directory || !category || category === "证券") &&
    (localRows.length > 0 || (!local.length && (directory || !selected.length) &&
      terms.every(word => (tzzbName + " 证券 投资账本").toLowerCase().includes(word))));
  const localList = showLocal && <TzzbAccounts key={mode} mode={mode} connection={connection}
    accounts={localRows} today={currentDay} visible={visible} />;
  const count = groups.length + (showLocal && visible ? localRows.reduce((n, a) => n + (a.balance?.holdings?.length ?? 0), 0) : 0);
  const paused = usePausedQuotes();
  const includesPaused = visible && (matching ? groups.flatMap(group => group.parts) : scoped).some(row =>
    row.holding && row.value !== null && paused.get(row.source.id)?.has(row.holding.symbol));
  const showTotal = !showLocal || (eligible.length > 0 && (!matching || groups.length > 0));
  const table = <div className="slim-section">
    <header className="slim-row">
      <h2>{source ? "账户持仓" : "持仓"} {(!showLocal || (visible && count > 0)) && <small>{count} 项</small>}</h2>
      <div className="slim-actions">
        <VibeSearchField label="搜索持仓" hideLabel fieldId="assets-holding-query"
          placeholder={source ? "搜索持仓" : "搜索代码、名称或账户"} value={search} onValueChange={source ? setAccountQuery : setQuery} />
        {!source && visible && eligible.length > 0 && <VibeButton type="button" variant="outline" aria-pressed={small}
          title={`隐藏组合中市值低于 10 ${currency} 的持仓`} onClick={() => setSmall(!small)}>
          {small && <VibeIcon name="check" />}{showLocal ? "隐藏组合小额" : "隐藏小额"}
        </VibeButton>}
      </div>
    </header>
    {localList}
    {(!showLocal || groups.length > 0) && <HoldingsTable {...common} total={basis} account={!!source} ascending={ascending} onSort={() => setAscending(!ascending)}
      table={holdingsTable} />}
  </div>;
  const heading = <div className="slim-row">
    {nav.direct ? <ReturnLink href={from}/> :
      <VibeButton type="button" variant="text" size="compact" onClick={back}>
        <VibeIcon name="arrow-left" />{parentName}
      </VibeButton>}
    {source && !view?.position && <VibeLink href={`/asset-sources/${encodeURIComponent(source.id)}?view=manage&returnTo=${encodeURIComponent("/assets?" + params.toString())}`}
      variant="outline"><VibeIcon name="sliders" />账户设置</VibeLink>}
  </div>;
  return <section data-testid="assets-holdings-workspace" className="slim-section slim-assets">
    {view ? <>
      {heading}
      {position && entry ? <PositionView {...common} group={position} entry={entry} back={back} context={context}
        total={portfolioTotal} focus={view.focus} onFocus={focus => { view.focus = focus; }}
        viewport={frame.candle} onViewportChange={next => { frame.candle = next; }} /> :
        !source || view.position ? <p className="slim-empty">当前快照中没有这项资产。</p> :
        <AccountView source={source} sources={accounts} snapshot={sources} manualRecords={manualRecords}
          members={members} trendHistory={bookHistory[source.id]} visible={visible} currency={currency} scheme={scheme} currentDay={currentDay}
          trend={frame.trend} onTrendChange={next => { frame.trend = next; }}
          count={allGroups.filter(group => group.sources.some(row => row.id === source.id)).length}
          onSource={id => onSource(id,true)} total={totals.get(source.id)}
          share={visible ? share(totals.get(source.id) ?? null, portfolioTotal)?.label : undefined}>
          {table}
        </AccountView>}
    </> : <>
      <header className="slim-row slim-header">
        <div className="slim-actions"><h1>资产</h1>
          <VibeSegmentedControl<typeof mode> label="资产视图" value={mode} onValueChange={next => { setPicker(false); setMode(next); }}
            options={[{ value: "assets", label: "按资产" }, { value: "accounts", label: "按账户" }]} />
        </div>
        <div className="slim-actions">
          <VibeLink variant="outline" href="/asset-sources"><VibeIcon name="database" still />来源管理</VibeLink>
          {!directory && (accounts.length > 0 || options.length > 0) && <SourceSelector sources={accounts} local={options} selected={selected} totals={totals} visible={visible}
            initialOpen={picker} onVisit={onSource} onChange={ids => { setSelected(ids); setCategory(null); }} />}
          <AddSourceLink />
        </div>
      </header>
      {(directory || showTotal) && <div className="slim-row slim-stats">
        {showTotal && <div className="slim-total">
          <div className="slim-actions"><small>{matching ? "匹配市值" : !directory && (selected.length || category) ? "筛选合计" : "资产总额"}{showLocal && "（不含 TZZB）"} · {currency}
            {(!matching && filtered.incomplete) && "（估值不完整）"}{includesPaused && " · 含停更报价"}</small>
            <AssetGlobalRefreshControl sources={eligible} currentDay={currentDay} onSource={onSource} hideSourceNames={!visible} />
          </div>
          <div><AssetFinancialValue>{!visible ? "••••••" : total == null ? "—" :
            <VibeLiveCounter value={formatAssetAmount(total)} animate transition={assetTotalTransition(currency)} />}</AssetFinancialValue></div>
        </div>}
        {directory ? <VibeSearchField label="搜索账户" fieldId="account-directory-query" hideLabel placeholder="搜索账户"
          value={directoryQuery} onValueChange={setDirectoryQuery} /> : <CategoryStrip sources={base} selected={category} onChange={setCategory} valuation={distribution} visible={visible} />}
      </div>}
      {liveSources.length || connection.state.phase !== "idle" ? directory ? <>
        {localList}
        <AccountDirectory sources={accounts} hasLocal={showLocal} groups={allGroups} manualRecords={manualRecords}
        query={directoryQuery} totals={totals} total={portfolioTotal} currency={currency} visible={visible} onSource={onSource} /></> : table : <p className="slim-empty">添加账户后，可以在这里查看持仓。</p>}
    </>}
  </section>;
}
