import type { TzzbSnapshot } from "@/shared/tzzb-preview";
import { PositionAmount } from "./holdings/table";
import { formatShanghaiDateTime } from "./shanghai-date-time";
import { SourceSymbol } from "./source-symbol";
import { tzzbPriorDay, type LocalTzzbSource } from "./tzzb-sources";
import { VibeNotice } from "./vibe/vibe-notice";
import { useWorkbenchDisplayPreferences } from "./workbench-display-preferences";

function quoteNote({ tzzb, quoteValuation, sync }: LocalTzzbSource) {
  if (!quoteValuation) {
    if (sync.error) return "当前保留上次成功账本数据，未用于长桥估值";
    return tzzb.holdingsCheck.status === "verified"
      ? "当前按同花顺原始账本展示"
      : "同花顺持仓明细未通过核对，未用于估值";
  }
  const { applied, latest } = quoteValuation;
  const stamp = "长桥最新报价 " + formatShanghaiDateTime(new Date(latest)) + " · ";
  if (!applied) return stamp + "报价早于持仓同步，未用于估值";
  const count = tzzb.holdings.length;
  return stamp + `长桥独立估值 ${applied}/${count} 项` + (applied < count ? "，其余沿用同花顺" : "") +
    "；不替代同花顺账本";
}

export function TzzbBalances({ snapshot: preview, account, attemptAt }: (
  | { snapshot: TzzbSnapshot; account?: never }
  | { account: LocalTzzbSource; snapshot?: never }
) & { attemptAt?: number | null }) {
  const { showSensitiveInfo: visible } = useWorkbenchDisplayPreferences();
  const snapshot = account ? account.tzzb : preview;
  const { syncedAt, available } = snapshot;
  const quotes = account?.quoteValuation;
  const asset = snapshot.asset;
  const market = snapshot.market;
  const broker = snapshot.brokerNamed ? "华林证券 · 普通账户" : "普通股票账户";
  return <>
    <div className="slim-row">
      {account ? <h1><SourceSymbol source={account} />同花顺 <small>{broker}</small></h1>
        : <h2><SourceSymbol source={{ kind: "plugin:tzzb" }} />{broker}</h2>}
      <small>{syncedAt ? "同花顺同步于 " + formatShanghaiDateTime(new Date(syncedAt)) + "（北京时间）" : "同花顺未提供有效同步时间"}</small>
    </div>
    {account && <small>{quoteNote(account)}</small>}
    {tzzbPriorDay(snapshot, attemptAt) && <VibeNotice tone="warning" role="status">
      持仓和资金沿用上次券商同步的数据。如有新成交或转账，请在手机投资账本同步并上传到电脑端。
    </VibeNotice>}
    <div className="slim-row slim-stats">
      <div className="slim-total">
        <small>同花顺总资产 · CNY</small>
        <div><PositionAmount value={asset} visible={visible} /></div>
      </div>
      <div className="slim-actions slim-readings">
        <article><small>同花顺总市值</small><PositionAmount value={market} visible={visible} /></article>
        <article><small>可用资金</small><PositionAmount value={available} visible={visible} /></article>
      </div>
    </div>
    {quotes && quotes.applied > 0 && <div className="slim-row slim-stats tzzb-quote-valuation">
      <div className="slim-total">
        <small>长桥独立估值总资产（不替代账本） · CNY</small>
        <div><PositionAmount value={quotes.estimatedTotal} visible={visible} /></div>
      </div>
      <div className="slim-actions slim-readings">
        <article><small>长桥估值总市值</small><PositionAmount value={quotes.market} visible={visible} /></article>
        <article><small>覆盖持仓</small><strong>{quotes.applied}/{snapshot.holdings.length} 项</strong></article>
      </div>
    </div>}
  </>;
}
