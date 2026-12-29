import { useContext } from "react";
import { mainlandQuoteSymbol, supportsLongbridgeCandlesticks } from "@/domain/longbridge-symbols";
import type { ReportingCurrency } from "@/domain/valuation";
import { formatAssetQuantity } from "../asset-price-display";
import { holdingTodayProfit, holdingQuoteSessionText, holdingValuationDetail } from "../asset-source-card/holding-detail-model";
import { HoldingCandlestickChart } from "../holding-candlestick-chart";
import { profitDirection, type ProfitColorScheme } from "../profit-color-scheme";
import { PortfolioRealtimeContext } from "../longbridge-realtime-notice";
import { formatShanghaiDateTime } from "../shanghai-date-time";
import { isLocalTzzbSource } from "../tzzb-sources";
import { VibeButton } from "../vibe/vibe-button";
import { VibeIcon } from "../vibe/vibe-icon";
import { PositionAmount, PositionPrice, PositionSources } from "./table";
import type { HoldingGroup } from "./model";

export function PositionView({ group, groups, onPosition, onSource, visible, scheme, currency, back }: {
  group: HoldingGroup;
  groups: HoldingGroup[];
  onPosition(key: string): void;
  onSource(id: string): void;
  visible: boolean;
  currency: ReportingCurrency;
  scheme: ProfitColorScheme;
  back(): void;
}) {
  const realtime = useContext(PortfolioRealtimeContext);
  const { holding, parts, label, price, quantity } = group;
  if (!holding) return null;
  const source = parts[0].source;
  const local = isLocalTzzbSource(source);
  const provider = local
    ? realtime?.liveSources.find(row => row.kind === "longbridge" && row.lifecycle !== "disconnected")
    : source.kind === "longbridge" ? source : undefined;
  const symbol = local ? mainlandQuoteSymbol(holding.symbol) : holding.symbol;
  const chart = visible && provider && provider.lifecycle !== "disconnected" && source.lifecycle !== "disconnected" &&
    (!local || !source.sync.error) && holding.assetClass === "securities" && symbol && supportsLongbridgeCandlesticks(symbol);
  const items = groups.filter(row => row.holding);
  const index = items.findIndex(row => row.key === group.key);
  const today = holdingTodayProfit(holding);
  let quoteLabel = holdingQuoteSessionText(holding) ?? holdingValuationDetail(holding);
  if (local) {
    const evidence = holding.quoteEvidence;
    quoteLabel = evidence?.provider.name === "longbridge" && evidence.quotedAt
      ? "长桥报价 · " + formatShanghaiDateTime(evidence.quotedAt)
      : "同花顺持仓快照 · " + formatShanghaiDateTime(source.snapshot.syncedAt);
  }
  return <section className="slim-section slim-enter" aria-label="持仓详情">
    <div className="slim-row">
      <h1>{label} <small>{holding.name === label ? "" : holding.name}</small></h1>
      <div className="slim-actions">
        {[-1, 1].map(step => <VibeButton key={step} type="button" variant="text" shape="square" size="compact"
          aria-label={step === 1 ? "下一项持仓" : "上一项持仓"} disabled={!items[index + step]}
          onClick={() => onPosition(items[index + step].key)}>
          <VibeIcon name={step === 1 ? "arrow-right" : "arrow-left"} /></VibeButton>)}
      </div>
    </div>
    <div className="slim-row slim-stats">
      <div className="slim-total">
        <div><PositionPrice row={group} visible={visible} unit={currency} />
          {visible && price != null && today && <small data-profit-color-scheme={scheme} className="profit-color-value"
            data-profit-direction={profitDirection(today.percent)}>{today.percent.startsWith("-") ? "" : "+"}{today.percent}%</small>}</div>
        <small>{price == null && parts.length > 1 ? "各来源单价不同" : quoteLabel}</small>
      </div>
      <div className="slim-actions slim-readings">
        <article><small>持仓市值</small><PositionAmount visible={visible} value={group.value} /></article>
        <article><small>持仓数量</small><strong className="slim-quantity">{!visible ? "••••••" : quantity == null ? "—" : formatAssetQuantity(quantity)}</strong></article>
        <article><small>平均成本</small><PositionPrice row={group} visible={visible} cost /></article>
        <article><small>持仓浮盈亏</small><PositionAmount visible={visible} value={group.profit} scheme={scheme} /></article>
      </div>
    </div>
    {chart && <HoldingCandlestickChart key={group.key} inline holding={local ? { ...holding, symbol } : holding} name={label}
      sourceId={source.id} realtimeSourceId={provider.id} profitColorScheme={scheme} onClose={back}
      realtimeState={realtime?.state} realtimeQuote={realtime?.quotes.get(symbol)?.quote} onRetryRealtime={realtime?.retry} />}
    <PositionSources rows={parts} visible={visible} scheme={scheme} onSource={onSource} currency={currency} />
    {visible && <details className="slim-evidence"><summary>行情依据</summary>
      {parts.map(row => row.holding && <p key={row.key}>{row.source.displayName || row.source.label} · {holdingValuationDetail(row.holding)}</p>)}
    </details>}
  </section>;
}
