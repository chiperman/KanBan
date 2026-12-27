import type { TzzbSnapshot } from "@/shared/tzzb-preview";
import { PositionAmount } from "./holdings/table";
import { formatShanghaiDateTime } from "./shanghai-date-time";
import { tzzbPriorDay } from "./tzzb-sources";
import { VibeNotice } from "./vibe/vibe-notice";
import { useWorkbenchDisplayPreferences } from "./workbench-display-preferences";

export function TzzbBalances({ snapshot, account = false, readAt }: {
  snapshot: TzzbSnapshot;
  account?: boolean;
  readAt?: number | null;
}) {
  const { showSensitiveInfo: visible } = useWorkbenchDisplayPreferences();
  const { syncedAt, asset, market, available } = snapshot;
  const Heading = account ? "h1" : "h2";
  return <>
    <div className="slim-row">
      <Heading>同花顺 <small>{snapshot.brokerNamed ? "华林证券 · 普通账户" : "普通股票账户"}</small></Heading>
      <small>{syncedAt ? "同花顺同步于 " + formatShanghaiDateTime(new Date(syncedAt)) + "（北京时间）" : "同花顺未提供有效同步时间"}</small>
    </div>
    {tzzbPriorDay(snapshot, readAt) && <VibeNotice tone="warning" role="status">
      持仓和资金沿用上次券商同步的数据。如有新成交或转账，请在手机投资账本同步并上传到电脑端。
    </VibeNotice>}
    <div className="slim-row slim-stats">
      <div className="slim-total">
        <small>总资产 · CNY</small>
        <div><PositionAmount value={asset} visible={visible} /></div>
      </div>
      <div className="slim-actions slim-readings">
        <article><small>总市值</small><PositionAmount value={market} visible={visible} /></article>
        <article><small>可用资金</small><PositionAmount value={available} visible={visible} /></article>
      </div>
    </div>
  </>;
}
