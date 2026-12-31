import { hasPortfolioSnapshot } from "@/domain/asset-sources";
import { hasCurrentAssetBalance } from "@/domain/daily-asset-snapshots";
import { decimalAdd } from "@/domain/decimal";
import { longbridgeOption, supportsLongbridgeCandlesticks } from "@/domain/longbridge-symbols";
import { sourceValuationInputs, type ReportingCurrency } from "@/domain/valuation";
import type { AssetExchangeRate, AssetHolding } from "@/server/ports";
import { AssetFinancialValue } from "../asset-financial-value";
import { assetHoldingDisplayName } from "../asset-holding-display";
import { formatAssetAmount, formatAssetQuantity, formatAssetUnitPrice } from "../asset-price-display";
import { sourceComparison } from "../daily-overview/sources-model";
import { sumKnown } from "../holdings/model";
import { profitDirection, type ProfitColorScheme } from "../profit-color-scheme";
import { formatShanghaiDateTime, formatShanghaiDayLabel } from "../shanghai-date-time";
import { signedAmount } from "../signed-amount";
import { SourceCoverage } from "../source-coverage";
import { VibeButton } from "../vibe/vibe-button";
import { holdingQuoteSessionText } from "./holding-detail-model";
import type { AssetSourceView } from "./types";

export type SourceAccountHistory = {
  recorded: string[] | null;
  prior: Record<ReportingCurrency, { day: string; amount: string | null } | null>;
};

const markets: Record<string, string> = { US: "美股", HK: "港股", SG: "新加坡", SH: "沪市", SZ: "深市" };
const currencies: Record<string, string> = { USD: "美元", HKD: "港币", CNY: "人民币" };

function byMarket(positions: AssetHolding[], visible: boolean) {
  const groups = new Map<string, { market: string; currency: string; items: AssetHolding[] }>();
  for (const holding of positions) {
    const market = holding.symbol.match(/\.([a-z]+)$/i)?.[1].toUpperCase() ?? "";
    const key = market + ":" + holding.currency;
    const group = groups.get(key) ?? { market, currency: holding.currency, items: [] };
    group.items.push(holding);
    groups.set(key, group);
  }
  if (!visible) {
    for (const { items } of groups.values()) items.sort((a, b) => a.symbol.localeCompare(b.symbol));
  }
  const order = (market: string) => market === "US" ? 0 : market === "HK" ? 1 : 2;
  return [...groups].sort(([, a], [, b]) => order(a.market) - order(b.market));
}

export function LongbridgeAccount({ source, directory, currentDay, currency, rates, visible, scheme, holdingKeys, openChart }: {
  source: AssetSourceView;
  directory: SourceAccountHistory;
  currentDay: string;
  currency: ReportingCurrency;
  rates: AssetExchangeRate[];
  visible: boolean;
  scheme: ProfitColorScheme;
  holdingKeys: ReadonlyMap<AssetHolding, string>;
  openChart(key: string): void;
}) {
  if (!hasPortfolioSnapshot(source)) return <p>仅有历史记录，暂无当前账户净值。</p>;
  const { amountIn, hasValueGap, holdings } = sourceValuationInputs(source, rates);
  const total = amountIn(currency);
  const previous = directory.prior[currency];
  const comparison = sourceComparison(total, !hasValueGap && hasCurrentAssetBalance(source, currentDay), previous?.amount);
  const change = comparison.state === "changed" ? comparison.change : null;
  const groups = byMarket(holdings.filter(item => item.assetClass !== "cash"), visible);
  const cash = new Map<string, string>();
  const aggregates: AssetHolding[] = [];
  for (const holding of holdings) {
    if (holding.assetClass !== "cash") continue;
    if (!holding.cashBalances?.length) aggregates.push(holding);
    for (const balance of holding.cashBalances ?? []) {
      cash.set(balance.currency, decimalAdd(cash.get(balance.currency) ?? "0", balance.amount));
    }
  }
  const valuation = source.snapshot.longbridgeValuation;
  const mask = "••••••";
  const amount = (value: string | null) => !visible ? mask : value === null ? "—" : formatAssetAmount(value);
  return <div className="broker-account">
    <div className="broker-account__summary">
      <div><small>账户总额 · {currency}</small>
        <AssetFinancialValue>{total === null ? "无法折算" : amount(total)}</AssetFinancialValue>
        {hasValueGap && <small>估值不完整</small>}
      </div>
      <div><small>{previous ? `较 ${formatShanghaiDayLabel(previous.day)} 变化` : "变动金额"} · {currency}</small>
        <strong className="profit-color-value" data-profit-color-scheme={scheme}
          data-profit-direction={visible && change !== null ? profitDirection(change) : "neutral"}>
          <AssetFinancialValue>{!visible ? mask : change === null ? "—" : signedAmount(change, formatAssetAmount)}</AssetFinancialValue>
        </strong>
      </div>
      <div>
        <strong>{valuation?.basis === "latest-quotes" ? "长桥账户净值已按可比行情调整" : "账户净值由长桥提供"}</strong>
        <small>下方持仓与现金仅供核对，不重复计入总额。</small>
      </div>
    </div>
    <div className="broker-account__columns">
      <div>
        {!groups.length && <p className="slim-empty">暂无证券持仓</p>}
        {groups.map(([key, { market, currency: unit, items }]) => {
          const title = (markets[market] ?? (market || "其他市场")) + "持仓";
          const value = sumKnown(items.map(item => item.marketValue));
          return <section key={key}>
            <header><h2>{title} <small>{items.length} 项</small></h2>
              <small>{value === null ? `市值不完整 · ${unit}` : <>持仓市值 <b>{amount(value)}</b> {unit}</>}</small>
            </header>
            <table aria-label={title + " · " + unit}>
              <thead><tr><th>证券</th><th>类型</th><th>数量</th><th>单价 · {unit}</th><th>市值 · {unit}</th></tr></thead>
              <tbody>{items.map(item => {
                const id = holdingKeys.get(item)!;
                const option = longbridgeOption(item.symbol);
                const name = assetHoldingDisplayName(item);
                const type = option || /期权|认购|认沽/.test(name) ? "期权" :
                  /基金|ETF/i.test(name) ? "基金" : market === "US" || market === "HK" ? "股票" : "证券";
                const chart = type !== "期权" && supportsLongbridgeCandlesticks(item.symbol);
                const price = item.currentPrice;
                const quote = holdingQuoteSessionText(item);
                return <tr key={id}>
                  <td>{chart ? <VibeButton type="button" variant="text" size="compact" wrap
                    aria-label={name + " K线"} onClick={() => openChart(id)}>{name}</VibeButton> : name}
                    <small>{option ? `${option.underlying} · ${option.day} 到期` : item.symbol}</small>
                    {quote && <small>{quote}</small>}
                    {!price && <small>{item.valuation.status === "quote-unavailable" ? "行情未接入" : "暂无单价"}</small>}
                  </td>
                  <td>{type}</td>
                  <td data-label="数量">{visible ? formatAssetQuantity(item.quantity) + (type === "期权" ? " 张" : type === "股票" ? " 股" : "") : mask}</td>
                  <td data-label="单价">{!visible ? mask : price ? formatAssetUnitPrice(price.amount, item.assetClass, 4) + (price.currency !== unit ? " " + price.currency : "") : "—"}</td>
                  <td data-label="市值">{amount(item.marketValue)}</td>
                </tr>;
              })}</tbody>
            </table>
          </section>;
        })}
      </div>
      <aside>
        <section>
          <header><h2>现金余额 {cash.size > 0 && <small>{cash.size} 种货币</small>}</h2></header>
          {cash.size ? <table aria-label="现金余额">
            <thead><tr><th>币种</th><th>原币余额</th></tr></thead>
            <tbody>{[...cash].map(([code, value]) => <tr key={code}>
              <td>{code} <small>{currencies[code]}</small></td><td>{amount(value)}</td>
            </tr>)}</tbody>
          </table> : !aggregates.length && <p>暂无现金明细</p>}
          {aggregates.map(item => <p key={holdingKeys.get(item)}>
            现金汇总 {amount(item.marketValue ?? item.quantity)} {item.currency}
            <small>（无原币明细）</small>
          </p>)}
        </section>
        <section>
          <header><h2>数据来源</h2></header>
          <dl>
            <div><dt>读取方式</dt><dd>长桥 CLI</dd></div>
            {valuation && <div><dt>净值读取</dt><dd>{valuation.reportedAt ? formatShanghaiDateTime(valuation.reportedAt) : "时间未知"}</dd></div>}
            <div><dt>最近更新</dt><dd>{source.sync.lastSuccessfulAt ? formatShanghaiDateTime(source.sync.lastSuccessfulAt) : "—"}</dd></div>
            <div><dt>历史覆盖<small>每日快照 · 近 30 天</small></dt><dd><SourceCoverage currentDay={currentDay} recorded={directory.recorded} /></dd></div>
          </dl>
        </section>
      </aside>
    </div>
  </div>;
}
