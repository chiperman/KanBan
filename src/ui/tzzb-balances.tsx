import type { TzzbSnapshot } from "@/shared/tzzb-preview";
import { PositionAmount } from "./holdings/table";
import { formatShanghaiDateTime } from "./shanghai-date-time";
import { SourceSymbol } from "./source-symbol";
import { tzzbPriorDay, type LocalTzzbSource } from "./tzzb-sources";
import { VibeNotice } from "./vibe/vibe-notice";
import { useWorkbenchDisplayPreferences } from "./workbench-display-preferences";

function quoteNote({ tzzb, quoteSummary }: LocalTzzbSource) {
  if (!quoteSummary) return "当前按同花顺报价估值";
  const { applied, latest } = quoteSummary;
  const stamp = "长桥最新报价 " + formatShanghaiDateTime(new Date(latest)) + " · ";
  if (!applied) return stamp + "报价早于持仓同步，沿用同花顺估值";
  const count = tzzb.holdings.length;
  return stamp + `${applied}/${count} 项按长桥报价估值` + (applied < count ? "，其余沿用同花顺" : "");
}

export function TzzbBalances({ snapshot: preview, account, readAt }: (
  | { snapshot: TzzbSnapshot; account?: never }
  | { account: LocalTzzbSource; snapshot?: never }
) & { readAt?: number | null }) {
  const { showSensitiveInfo: visible } = useWorkbenchDisplayPreferences();
  const snapshot = account ? account.tzzb : preview;
  const { syncedAt, available } = snapshot;
  const quotes = account?.quoteSummary;
  const asset = account?.snapshot.total.amount ?? snapshot.asset;
  const market = quotes?.market ?? snapshot.market;
  const broker = snapshot.brokerNamed ? "华林证券 · 普通账户" : "普通股票账户";
  return <>
    <div className="slim-row">
      {account ? <h1><SourceSymbol source={account} />同花顺 <small>{broker}</small></h1>
        : <h2><SourceSymbol source={{ kind: "plugin:tzzb" }} />{broker}</h2>}
      <small>{syncedAt ? "同花顺同步于 " + formatShanghaiDateTime(new Date(syncedAt)) + "（北京时间）" : "同花顺未提供有效同步时间"}</small>
    </div>
    {account && <small>{quoteNote(account)}</small>}
    {tzzbPriorDay(snapshot, readAt) && <VibeNotice tone="warning" role="status">
      持仓和资金沿用上次券商同步的数据。如有新成交或转账，请在手机投资账本同步并上传到电脑端。
    </VibeNotice>}
    <div className="slim-row slim-stats">
      <div className="slim-total">
        <small>{quotes?.applied ? "总资产估值" : "总资产"} · CNY</small>
        <div><PositionAmount value={asset} visible={visible} /></div>
      </div>
      <div className="slim-actions slim-readings">
        <article><small>总市值</small><PositionAmount value={market} visible={visible} /></article>
        <article><small>可用资金</small><PositionAmount value={available} visible={visible} /></article>
      </div>
    </div>
  </>;
}
