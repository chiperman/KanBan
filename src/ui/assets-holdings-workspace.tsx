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
import { currentPortfolio } from "@/domain/current-portfolio";
import { buildTotalValuation, compareNullableDecimalDescending } from "@/domain/valuation";
import { AssetFinancialValue, assetTotalTransition } from "./asset-financial-value";
import { createHoldingSearch } from "./asset-holding-display";
import { formatAssetAmount } from "./asset-price-display";
import { AssetGlobalRefreshControl } from "./asset-refresh-controls";
import { useTzzbConnection } from "./tzzb-connection";
import { LocalDetail, localPositions } from "./holdings/tzzb";
import { accountDetails, snapshotContext, TzzbEmpty, tzzbName } from "./tzzb-overview";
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
  const connection = useTzzbConnection();
  return <CurrentAssets connection={connection} key={params.get("detail") ?? params.get("source")} nav={nav} {...props} />;
}

type Valued = { value: string | null };
function aboveThreshold({ value }: Valued) {
  return value === null || decimalCompare(value.replace(/^-/, ""), "10") >= 0;
}

function CurrentAssets({ nav, connection, sources, manualRecords, members, bookHistory, liveSources, profitColorScheme: scheme, currentDay }: AssetsProps & { connection: ReturnType<typeof useTzzbConnection>; nav: ReturnType<typeof useHoldingsNavigation> }) {
  const params = useSearchParams();
  const { frame, view, saved, back } = nav;
  const [mode, setMode] = useState(saved?.mode ?? "assets");
  const directory = !view && mode === "accounts";
  const from = portfolioReturn(params.get("from"), "/assets");
  const { showSensitiveInfo: visible, currency } = useWorkbenchDisplayPreferences();
  const [selected, setSelected] = useState<string[]>(saved?.selected ?? []);
  const [category, setCategory] = useState<SourceCategory | null>(saved?.category ?? null);
  const fromTzzb = params.get("provider") === "tzzb";
  const initialQuery = saved?.query ?? (fromTzzb ? "TZZB" : params.get("query") ?? "");
  const [directoryQuery, setDirectoryQuery] = useState(visible ? saved?.directoryQuery ?? "" : "");
  const [query, setQuery] = useState(visible || initialQuery === "TZZB" ? initialQuery : "");
  const [accountQuery, setAccountQuery] = useState(visible ? saved?.accountQuery ?? "" : "");
  const [wasVisible, setWasVisible] = useState(visible);
  if (wasVisible !== visible) {
    setWasVisible(visible);
    if (!visible) {
      setDirectoryQuery("");
      setAccountQuery("");
      if (query !== "TZZB") setQuery("");
    }
  }
  const [small, setSmall] = useState(saved?.small ?? false);
  const [ascending, setAscending] = useState(saved?.ascending ?? false);
  const [picker, setPicker] = useState(!view && !saved && params.get("picker") === "open");
  const source = liveSources.find(row => row.id === view?.source);
  const status = connection.state.phase === "connected" ? connection.state.status : null;
  const scope = useMemo(() => currentPortfolio(liveSources, status, currentDay, visible), [liveSources, status, currentDay, visible]);
  const portfolio = useMemo(() => scope.value(currency), [scope, currency]);
  const balances = useMemo(() => buildTotalValuation(liveSources, currency, "source"), [liveSources, currency]);
  const totals = new Map(balances.groups.map(row => [row.key, row.amount]));
  const accounts = visible ? [...liveSources].sort((a,b) => compareNullableDecimalDescending(totals.get(a.id) ?? null, totals.get(b.id) ?? null)) : liveSources;
  const positions = useMemo(() => positionsFor(liveSources, manualRecords, currentDay, currency),
    [liveSources, manualRecords, currentDay, currency]);
  const local = status?.assets?.accounts ?? [];
  const snapshot = snapshotContext(status);
  const localAccounts = local.map((account, index) => ({
    account, category: categoryOf({ kind: "plugin:tzzb", portfolio: account.portfolio }), today: currentDay, title: visible && account.name || account.kind + " " + (index + 1),
    snapshot, messages: visible ? accountDetails(account, currentDay, snapshot) : [],
  }));
  const options = localAccounts.map(({ account, title }) => ({
    kind: "plugin:tzzb" as const, portfolio: account.portfolio,
    id: "tzzb:" + account.key, name: tzzbName + " · " + title,
  }));
  const activeLocal = localAccounts.find(row => row.account.key === view?.local?.key);
  const validSelection = selected.filter(id => liveSources.some(row => row.id === id) ||
    options.some(row => row.id === id) ||
    (id.startsWith("tzzb:") && connection.state.phase === "idle" && !connection.state.checked));
  if (validSelection.length !== selected.length) setSelected(validSelection);
  const base = useMemo(() => !directory && selected.length
    ? liveSources.filter(row => selected.includes(row.id)) : liveSources, [directory, selected, liveSources]);
  const types = [...base, ...options.filter(row => directory || !selected.length || selected.includes(row.id))];
  const classified = types.filter(row => row.portfolio?.included ?? row.kind !== "plugin:tzzb");
  if (category && !classified.some(row => categoryOf(row) === category)) setCategory(null);
  const eligible = useMemo(() => !directory && category
    ? base.filter(row => categoryOf(row) === category) : base, [directory, category, base]);
  const distribution = useMemo(() => directory || !selected.length ? portfolio
    : scope.value(currency, new Set(selected)), [directory, selected, currency, portfolio, scope]);
  const filtered = !directory && category
    ? scope.value(currency, new Set(types.filter(row => categoryOf(row) === category).map(row => row.id))) : distribution;
  const allGroups = useMemo(() => groupPositions(positions), [positions]);
  const scoped = useMemo(() => {
    if (source) return positions.filter(row => row.source.id === source.id);
    if (eligible === liveSources) return positions;
    const ids = new Set(eligible.map(row => row.id));
    return positions.filter(row => ids.has(row.source.id));
  }, [positions, source, eligible, liveSources]);
  const search = source ? accountQuery : query;
  // 来源链接只匹配同花顺。用户改动搜索后恢复普通持仓搜索。
  const tzzbOnly = fromTzzb && !source && query === "TZZB";
  const matched = useMemo(() => {
    if (tzzbOnly) return [];
    const match = search.trim() ? createHoldingSearch(search) : null;
    const subset = match ? scoped.filter(row => match(row.holding, row.source)) : scoped;
    return subset.length === positions.length ? allGroups : groupPositions(subset);
  }, [scoped, search, positions, allGroups, tzzbOnly]);
  const byValue = useMemo(() => (a: Valued, b: Valued) => ascending && a.value !== null && b.value !== null
    ? decimalCompare(a.value, b.value)
    : compareNullableDecimalDescending(a.value, b.value), [ascending]);
  const groups = useMemo(() => {
    if (!visible) return matched;
    return (!source && small ? matched.filter(aboveThreshold) : [...matched]).sort(byValue);
  }, [matched, visible, source, small, byValue]);
  const entry = (!view?.source || source) && groups.find(row => row.key === view?.position);
  const position = entry && allGroups.find(row => row.key === entry.key);
  const portfolioTotal = portfolio.incomplete || portfolio.missingConversion ? null : portfolio.amount;
  const context = [
    !source && selected.length && `已选 ${selected.length} 个账户`,
    !source && category, search.trim() && `搜索「${search.trim()}」`,
    !source && visible && small && "隐藏小额",
  ].filter(Boolean).join(" · ");
  const matching = !directory && (!!query.trim() || (visible && small));
  const basis = filtered.incomplete || filtered.missingConversion ? null : filtered.amount;
  const tableScope = JSON.stringify([source?.id,selected,category,search,small,visible,ascending]);
  const terms = (directory ? directoryQuery : query).toLowerCase().split(/\s+/).filter(Boolean);
  const localRows = localAccounts.filter(({ account, category: type }, i) => {
    if (view || (!directory && ((category && category !== type) || (selected.length && !selected.includes(options[i].id))))) return false;
    return !directory || terms.every(word => (options[i].name + " " + account.kind + " " + type + " 投资账本").toLowerCase().includes(word));
  });
  const extra = directory ? [] : localRows.flatMap(row => localPositions(row, terms, visible, currency))
    .filter(row => !visible || !small || aboveThreshold(row));
  const total = matching ? sumKnown([
    ...groups.filter(row => row.sources[0].portfolio?.included !== false).map(row => row.value),
    ...extra.filter(row => row.holding && row.local.account.portfolio?.included).map(row => row.value),
  ]) : filtered.missingConversion ? null : filtered.amount;
  const combined = extra.length ? [...groups, ...extra] : groups;
  if (visible && extra.length) combined.sort(byValue);
  const holdingsTable = useHoldingsTable(combined, tableScope, saved?.table);
  useLayoutEffect(() => {
    frame.filters = {
      mode, directoryQuery, selected, category, query, small, ascending, accountQuery,
      table: holdingsTable.bookmark,
    };
  });
  function onLocal(key: string, holding?: string) {
    setPicker(false);
    nav.navigate({ local: { key, holding } }, false);
  }
  function onSource(id: string, replace = false) {
    setPicker(false);
    if (id.startsWith("tzzb:")) return onLocal(id.slice(5));
    nav.navigate({ source: id }, replace);
  }
  function onPosition(key: string, id?: string) {
    nav.navigate({ source: source?.id, position: key, focus: id ? { kind: "account", id } : undefined }, !!view?.position);
  }
  const parentSource = accounts.find(row => row.id === nav.parent?.source);
  const parentLocal = localAccounts.find(row => row.account.key === nav.parent?.local?.key);
  const parentName = parentLocal ? nav.parent?.local?.holding ? "持仓详情" : parentLocal.title : nav.parent?.position ? allGroups.find(row => row.key === nav.parent?.position)?.label ?? "资产详情"
    : parentSource ? assetSourceDisplayName(parentSource) : "资产";
  const common = { currency, visible, scheme, groups, onPosition, onSource };
  const paused = usePausedQuotes();
  const includesPaused = visible && (matching ? groups.flatMap(group => group.parts) : scoped).some(row =>
    row.holding && row.value !== null && paused.get(row.source.id)?.has(row.holding.symbol));
  const showTotal = types.length > 0 && (directory || !tzzbOnly || total !== null);
  const totalLabel = matching ? (extra.length ? "组合匹配市值" : "匹配市值")
    : !directory && (selected.length || category) ? (extra.length ? "组合筛选合计" : "筛选合计")
    : "总资产";
  const count = groups.length + extra.filter(row => row.holding).length;
  const table = <div className="slim-section">
    <header className="slim-row">
      <h2>{source ? "账户持仓" : "持仓"} {(!extra.length || visible) && <small>{count} 项</small>}</h2>
      <div className="slim-actions">
        <VibeSearchField label="搜索持仓" hideLabel fieldId="assets-holding-query"
          placeholder={source ? "搜索持仓" : "搜索代码、名称或账户"} value={search} onValueChange={source ? setAccountQuery : setQuery} />
        {!source && visible && (eligible.length > 0 || localRows.length > 0) && <VibeButton type="button" variant="outline" aria-pressed={small}
          title={`隐藏市值低于 10 ${currency} 的持仓`} onClick={() => setSmall(!small)}>
          {small && <VibeIcon name="check" />}隐藏小额
        </VibeButton>}
      </div>
    </header>
    {!combined.length && tzzbOnly && !view && !local.length && connection.state.phase !== "idle" ?
      <TzzbEmpty connection={connection} /> :
    <HoldingsTable {...common} groups={combined} onLocal={onLocal} total={basis} account={!!source} ascending={ascending} onSort={() => setAscending(!ascending)}
      table={holdingsTable} />}
  </div>;
  const heading = <div className="slim-row">
    {nav.direct ? <ReturnLink href={from}/> :
      <VibeButton type="button" variant="text" size="compact" onClick={back}>
        <VibeIcon name="arrow-left" />{parentName}
      </VibeButton>}
    {((source && !view?.position) || (activeLocal && !view?.local?.holding)) && <VibeLink prefetch={false}
      href={(activeLocal ? "/asset-sources/tzzb?from=assets&account=" + activeLocal.account.key : "/asset-sources/" + encodeURIComponent(source!.id) + "?view=manage") +
        "&returnTo=" + encodeURIComponent("/assets?" + params.toString())}
      variant="outline"><VibeIcon name="sliders" />账户设置</VibeLink>}
  </div>;
  return <section data-testid="assets-holdings-workspace" className="slim-section slim-assets">
    {view ? <>
      {heading}
      {view.local ? activeLocal ? <LocalDetail row={activeLocal} selected={view.local.holding} today={currentDay}
        visible={visible} onVisit={onLocal} /> : <p className="slim-empty">当前快照中没有这个账户。</p> :
        position && entry ? <PositionView {...common} group={position} entry={entry} back={back} context={context}
        total={position.sources[0].portfolio?.included === false ? null : portfolioTotal} focus={view.focus} onFocus={focus => { view.focus = focus; }}
        viewport={frame.candle} onViewportChange={next => { frame.candle = next; }} /> :
        !source || view.position ? <p className="slim-empty">当前快照中没有这项资产。</p> :
        <AccountView source={source} sources={accounts} snapshot={sources} manualRecords={manualRecords}
          members={members} trendHistory={bookHistory[source.id]} visible={visible} currency={currency} scheme={scheme} currentDay={currentDay}
          trend={frame.trend} onTrendChange={next => { frame.trend = next; }}
          count={allGroups.filter(group => group.sources.some(row => row.id === source.id)).length}
          onSource={id => onSource(id,true)} total={totals.get(source.id)}
          share={visible && source.portfolio?.included !== false ? share(totals.get(source.id) ?? null, portfolioTotal)?.label : undefined}>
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
          {!directory && (accounts.length > 0 || options.length > 0) && <SourceSelector key={String(visible)} sources={accounts} local={options} selected={selected} totals={totals} visible={visible}
            initialOpen={picker} onVisit={onSource} onChange={ids => { setSelected(ids); setCategory(null); }} />}
          <AddSourceLink />
        </div>
      </header>
      {(directory || showTotal) && <div className="slim-row slim-stats">
        {showTotal && <div className="slim-total">
          <div className="slim-actions"><small>{totalLabel} · {currency}
            {(!matching && filtered.incomplete) && "（估值不完整）"}{includesPaused && " · 含停更报价"}</small>
            <AssetGlobalRefreshControl sources={eligible} currentDay={currentDay} onSource={onSource} hideSourceNames={!visible} />
          </div>
          {visible && !matching && !scope.accounts.length && !scope.unavailable.size && <small>暂无计入总资产的账户</small>}
          <div><AssetFinancialValue>{!visible ? "••••••" : total == null ? "—" :
            <VibeLiveCounter value={formatAssetAmount(total)} animate transition={assetTotalTransition(currency)} />}</AssetFinancialValue></div>
        </div>}
        {directory ? <VibeSearchField label="搜索账户" fieldId="account-directory-query" hideLabel placeholder="搜索账户"
          value={directoryQuery} onValueChange={setDirectoryQuery} /> : <CategoryStrip sources={classified} selected={category} onChange={setCategory} valuation={distribution} visible={visible} />}
      </div>}
      {liveSources.length || connection.state.phase !== "idle" ? directory ?
        <AccountDirectory sources={accounts} local={localRows} groups={allGroups} manualRecords={manualRecords}
        query={directoryQuery} totals={totals} total={portfolioTotal} currency={currency} visible={visible} onSource={onSource} /> : table : <p className="slim-empty">添加账户后，可以在这里查看持仓。</p>}
    </>}
  </section>;
}
