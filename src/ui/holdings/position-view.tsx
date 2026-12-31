import { useContext, useState } from "react";
import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import { isLocalTzzbSource } from "../tzzb-sources";
import { mainlandQuoteSymbol, supportsLongbridgeCandlesticks } from "@/domain/longbridge-symbols";
import type { ReportingCurrency } from "@/domain/valuation";
import { AssetFinancialValue } from "../asset-financial-value";
import { formatAssetAmount, formatAssetQuantity, formatAssetUnitPrice } from "../asset-price-display";
import { holdingQuoteSessionText, holdingValuationDetail } from "../asset-source-card/holding-detail-model";
import { SourceCashBalances } from "../asset-source-card/source-cash-balances";
import { HoldingCandlestickChart, type CandleViewport } from "../holding-candlestick-chart";
import { PortfolioRealtimeContext } from "../longbridge-realtime-notice";
import type { ProfitColorScheme } from "../profit-color-scheme";
import { SourceSymbol } from "../source-symbol";
import { VibeButton } from "../vibe/vibe-button";
import { VibeIcon } from "../vibe/vibe-icon";
import { PositionAmount } from "./table";
import { holdingFocus, share, type HoldingGroup, type HoldingScope } from "./model";

export function PositionView({ group, entry, groups, focus, onFocus, context, total, viewport, onViewportChange,
  onPosition, onSource, visible, scheme, currency, back }: {
  group: HoldingGroup;
  entry: HoldingGroup;
  groups: HoldingGroup[];
  focus?: HoldingScope;
  onFocus(scope: HoldingScope): void;
  context: string;
  total: string | null;
  viewport?: CandleViewport;
  onViewportChange(value: CandleViewport): void;
  onPosition(key: string): void;
  onSource(id: string): void;
  visible: boolean;
  currency: ReportingCurrency;
  scheme: ProfitColorScheme;
  back(): void;
}) {
  const realtime = useContext(PortfolioRealtimeContext);
  const [choice, setChoice] = useState(focus);
  const { accounts, filtered, current, selected } = holdingFocus(group, entry, choice);
  const { label, holding } = group;
  if (!holding) return null;
  // 行情绑定标的，账户选择只改变持仓读数。断开的快照仍可参与分布。
  const provider = realtime?.liveSources.find(row => row.kind === "longbridge" && row.lifecycle !== "disconnected");
  const market = group.parts.find(row => row.source.kind === "longbridge" && row.source.lifecycle !== "disconnected") ??
    (provider && group.parts.find(row => isLocalTzzbSource(row.source) && !row.source.sync.error && row.source.lifecycle !== "disconnected"));
  const local = market && isLocalTzzbSource(market.source);
  const symbol = local ? mainlandQuoteSymbol(holding.symbol) : holding.symbol;
  const chart = market?.holding && holding.assetClass === "securities" && symbol && supportsLongbridgeCandlesticks(symbol);
  const items = groups.filter(row => row.holding);
  const index = items.findIndex(row => row.key === group.key);
  const cash = holding.assetClass === "cash";
  const unit = cash ? holding.currency : holding.assetClass === "crypto" ? label : supportsLongbridgeCandlesticks(label) ? "股" : "份";
  const mask = "••••••";
  const qty = (row: HoldingGroup) => !visible ? mask : row.quantity == null ? "—" : formatAssetQuantity(row.quantity);
  const price = (value: string | null) => !visible ? mask : value == null ? "—" : formatAssetUnitPrice(value, holding.assetClass);
  const name = selected.kind === "filtered" ? "列表筛选" :
    selected.kind === "account" ? assetSourceDisplayName(current.sources[0]) : "全部账户";
  function option(row: HoldingGroup, scope: HoldingScope) {
    const source = scope.kind === "account" ? row.sources[0] : undefined;
    const title = source ? assetSourceDisplayName(source) : scope.kind === "all" ? "全部账户" : "列表筛选";
    const active = scope.kind === selected.kind && (selected.kind !== "account" || selected.id === source?.id);
    return <div className="holding-allocation" data-selected={active} key={source ? "source:" + source.id : scope.kind}>
      <VibeButton type="button" variant="text" wrap aria-pressed={active} onClick={() => {
        setChoice(scope);
        onFocus(scope);
      }}>
        <i aria-hidden="true" />
        {source ? <SourceSymbol source={source} /> : <VibeIcon name="holdings" still />}
        <span><strong>{title}</strong><small>{qty(row)} {unit}{visible && <> · {share(row.value, group.value)?.label ?? "—"}</>}</small></span>
        <PositionAmount value={row.value} visible={visible} />
      </VibeButton>
      {source && <VibeButton type="button" size="compact" variant="text" shape="square"
        aria-label={`进入${title}账户详情`} onClick={() => onSource(source.id)}><VibeIcon name="arrow-right" /></VibeButton>}
    </div>;
  }
  const account = current.sources[0];
  const estimate = isLocalTzzbSource(account) && account.quoteValuation?.holdings.find(item =>
    item.symbol === holding.symbol && item.quoteEvidence?.provider.name === "longbridge");
  const evidence = current.parts.map(({ key, source, holding: item }) => item && <div key={key}>
    <strong>{assetSourceDisplayName(source)}</strong>
    <p>{holdingQuoteSessionText(item) ?? holdingValuationDetail(item)}</p>
    {item.valuation.status !== "valued" && item.currentPrice && <p>{holdingValuationDetail(item)}</p>}
    {cash && item.cashBalances && <SourceCashBalances balances={item.cashBalances} showSensitiveInfo={visible} formatAmount={formatAssetAmount} />}
  </div>);
  return <section className="slim-section slim-enter" aria-label="资产详情">
    <div className="slim-row">
      <div className="slim-actions"><h1>{label}{holding.name !== label && <small>{holding.name}</small>}</h1>
        <span className="holding-scope" aria-live="polite"><VibeIcon name="holdings" still />{name}</span>
        {context && <small>{context}</small>}
      </div>
      <div className="slim-actions">
        {[-1, 1].map(step => <VibeButton key={step} type="button" variant="text" shape="square" size="compact"
          aria-label={step === 1 ? "下一项持仓" : "上一项持仓"} disabled={!items[index + step]}
          onClick={() => onPosition(items[index + step].key)}>
          <VibeIcon name={step === 1 ? "arrow-right" : "arrow-left"} /></VibeButton>)}
      </div>
    </div>
    <div className="account-metrics holding-metrics" aria-live="polite">
      <article><span>{isLocalTzzbSource(account) ? "同花顺持仓市值" : "持仓市值"}</span><div><PositionAmount visible={visible} value={current.value} unit={currency} /></div></article>
      <article><span>持仓数量</span><div><AssetFinancialValue unit={unit}>{qty(current)}</AssetFinancialValue></div></article>
      <article><span>单价</span><div><AssetFinancialValue unit={currency}>{price(current.price)}</AssetFinancialValue></div>
        {visible && !current.price && current.parts.some(row => row.price != null) && <small>各账户报价不一致</small>}</article>
      <article><span>占总资产</span><div><AssetFinancialValue>{visible ? share(current.value, total)?.label ?? "—" : mask}</AssetFinancialValue></div></article>
    </div>
    {estimate && estimate.currentPrice && visible && <small>长桥独立估值 · CNY　现价 {formatAssetUnitPrice(estimate.currentPrice.amount, "securities", 4)}
      {" · 市值 "}<PositionAmount value={estimate.marketValue} visible /></small>}
    <div className="holding-focus">
      <div className="slim-section">
        {chart && visible && market.holding && symbol ? <>
          <HoldingCandlestickChart inline holding={local ? { ...market.holding, symbol } : market.holding} name={label}
            sourceId={market.source.id} realtimeSourceId={local ? provider?.id : market.source.id}
            viewport={viewport} onViewportChange={onViewportChange} profitColorScheme={scheme} onClose={back}
            realtimeState={realtime?.state} realtimeQuote={realtime?.quotes.get(market.source.id)?.get(symbol)?.quote} onRetryRealtime={realtime?.retry} />
          <details className="slim-evidence"><summary>行情依据</summary>{evidence}</details>
        </> : <section className="slim-section holding-valuation">
          <h2>{cash ? "账户现金" : "估值依据"}</h2>
          {visible ? evidence : <small>关键信息已隐藏</small>}
        </section>}
      </div>
      <section className="slim-section" aria-label="持有账户">
        <div className="slim-row"><h2>持有账户 <small>{accounts.length}</small></h2><small>持仓占比 · 市值 {currency}</small></div>
        <div>
          {accounts.length > 1 && option(group, { kind: "all" })}
          {filtered && option(filtered, { kind: "filtered" })}
          {accounts.map(row => option(row, { kind: "account", id: row.sources[0].id }))}
        </div>
        {!cash && <div className="holding-cost">
          <div><small>平均成本 · {currency}</small><div><AssetFinancialValue>{price(current.cost)}</AssetFinancialValue></div></div>
          <div><small>浮盈亏 · {currency}</small><div><PositionAmount value={current.profit} visible={visible} scheme={scheme} /></div></div>
          {visible && current.parts.some(row => row.holding?.costPrice == null) && <small>所选持仓缺少成本记录。</small>}
        </div>}
      </section>
    </div>
  </section>;
}
