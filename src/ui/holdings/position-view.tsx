import { useSearchParams } from "next/navigation";
import { useContext } from "react";
import { USDT_USD_FALLBACK_SOURCE } from "@/domain/assets";
import { supportsLongbridgeCandlesticks } from "@/domain/longbridge-symbols";
import type { ReportingCurrency } from "@/domain/valuation";
import { AssetFinancialValue } from "../asset-financial-value";
import { formatAssetQuantity, formatAssetUnitPrice } from "../asset-price-display";
import { holdingTodayProfit, holdingQuoteSessionText, holdingValuationDetail } from "../asset-source-card/holding-detail-model";
import { HoldingCandlestickChart } from "../holding-candlestick-chart";
import { profitDirection, type ProfitColorScheme } from "../profit-color-scheme";
import { PortfolioRealtimeContext } from "../longbridge-realtime-notice";
import { PluginServiceButton, useServiceStatus } from "../plugin-marketplace/service-settings";
import { VibeButton } from "../vibe/vibe-button";
import { VibeIcon } from "../vibe/vibe-icon";
import { PositionAmount, PositionSources } from "./table";
import type { HoldingGroup } from "./model";

function coinGeckoHint(parts: HoldingGroup["parts"]) {
  for (const { source, holding } of parts) {
    if (!holding || source.lifecycle === "disconnected") continue;
    if (holding.valuation.status === "unvalued" && holding.valuation.missingPriceService === "coinGecko") {
      return "配置行情后可为持仓估值。";
    }
    if (source.kind === "bit" && holding.valuation.status === "unvalued" && ["BTC", "USDT"].includes(holding.symbol) &&
      (holding.sourceProduct === "wallet" || holding.sourceProduct === "balance-plus")) {
      return "可使用 CoinGecko 参考行情。";
    }
    if (holding.symbol === "USDT" && (source.kind === "binance" || source.kind === "bitget" || source.kind === "okx")) {
      // USDT 计价账户单独记录换算汇率，美元计价账户可能把汇率并入持仓单价。
      const estimated = holding.currency === "USDT"
        ? source.snapshot.exchangeRates.some(rate => rate.baseCurrency === "USDT" &&
          rate.quoteCurrency === "USD" && rate.source === USDT_USD_FALLBACK_SOURCE)
        : holding.valuation.status === "valued" && holding.valuation.priceSource.endsWith(USDT_USD_FALLBACK_SOURCE);
      if (estimated) return "当前按 1 USDT = 1 USD 估算，可配置参考行情。";
    }
  }
  return null;
}

function CoinGeckoSetup({ hint }: { hint: string }) {
  const demo = useSearchParams().get("mode") === "demo";
  const services = useServiceStatus(!demo);
  if (demo || services.data?.coinGecko.configured !== false) return null;
  return <div className="slim-actions">
    <small>{hint}</small>
    <PluginServiceButton service="coinGecko" label="配置 CoinGecko" variant="outline" onClose={services.reload} />
  </div>;
}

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
  const { holding, parts, label, description, price, quantity } = group;
  if (!holding) return null;
  const source = parts[0].source;
  const quote = realtime?.quotes.get(holding.symbol)?.quote;
  const chart = source.kind === "longbridge" && source.lifecycle !== "disconnected" &&
    holding.assetClass === "securities" && supportsLongbridgeCandlesticks(holding.symbol);
  const items = groups.filter(row => row.holding);
  const index = items.findIndex(row => row.key === group.key);
  const today = holdingTodayProfit(holding);
  const hint = visible && coinGeckoHint(parts);
  return <section className="slim-section slim-enter" aria-label="持仓详情">
    <div className="slim-row">
      <h1>{label} <small>{description}</small></h1>
      <div className="slim-actions">
        {[-1, 1].map(step => <VibeButton key={step} type="button" variant="text" shape="square" size="compact"
          aria-label={step === 1 ? "下一项持仓" : "上一项持仓"} disabled={!items[index + step]}
          onClick={() => onPosition(items[index + step].key)}>
          <VibeIcon name={step === 1 ? "arrow-right" : "arrow-left"} /></VibeButton>)}
      </div>
    </div>
    <div className="slim-row slim-stats">
      <div className="slim-total">
        <div><AssetFinancialValue unit={currency}>{!visible ? "••••••" : price == null ? "—" : formatAssetUnitPrice(price, holding.assetClass)}</AssetFinancialValue>
          {visible && price != null && today && <small data-profit-color-scheme={scheme} className="profit-color-value"
            data-profit-direction={profitDirection(today.percent)}>{today.percent.startsWith("-") ? "" : "+"}{today.percent}%</small>}</div>
        <small>{price == null && parts.length > 1 ? "各账户单价不同" : holdingQuoteSessionText(holding) ?? holdingValuationDetail(holding)}</small>
      </div>
      <div className="slim-actions slim-readings">
        <article><small>持仓市值</small><PositionAmount visible={visible} value={group.value} /></article>
        <article><small>持仓数量</small><strong className="slim-quantity">{!visible ? "••••••" : quantity == null ? "—" : formatAssetQuantity(quantity)}</strong></article>
        <article><small>平均成本</small><PositionAmount visible={visible} value={group.cost} /></article>
        <article><small>持仓浮盈亏</small><PositionAmount visible={visible} value={group.profit} scheme={scheme} /></article>
      </div>
    </div>
    {chart && visible && <HoldingCandlestickChart key={group.key} inline holding={holding} name={label}
      sourceId={source.id} profitColorScheme={scheme} onClose={back}
      realtimeState={realtime?.state} realtimeQuote={quote} onRetryRealtime={realtime?.retry} />}
    <PositionSources rows={parts} total={group.value} visible={visible} scheme={scheme}
      onSource={onSource} currency={currency} />
    {visible && <div className="slim-row">
      <details className="slim-evidence"><summary>行情依据</summary>
        {parts.map(row => row.holding && <p key={row.key}>{row.source.displayName || row.source.label} · {holdingValuationDetail(row.holding)}</p>)}
      </details>
      {hint && <CoinGeckoSetup hint={hint} />}
    </div>}
  </section>;
}
