import type { ReactNode } from "react";
import { tzzbIssueFromDiagnosticCode, type TzzbIssue, type TzzbSnapshot } from "@/shared/tzzb-preview";
import { sourceRecoveryAction, sourceSyncStatus } from "./asset-source-status";
import { PositionAmount } from "./holdings/table";
import { formatShanghaiDateTime } from "./shanghai-date-time";
import { SourceSymbol } from "./source-symbol";
import { tzzbPriorDay, type LocalTzzbSource } from "./tzzb-sources";
import { VibeLink } from "./vibe/vibe-button";
import { VibeDisclosure } from "./vibe/vibe-disclosure";
import { VibeIcon } from "./vibe/vibe-icon";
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

export function TzzbBalances({ snapshot: preview, account, issue: connectionIssue, attemptAt, switcher }: (
  | { snapshot: TzzbSnapshot; issue: TzzbIssue | null; account?: never }
  | { account: LocalTzzbSource; snapshot?: never; issue?: never }
) & { attemptAt?: number | null; switcher?: ReactNode }) {
  const { showSensitiveInfo: visible } = useWorkbenchDisplayPreferences();
  const snapshot = account ? account.tzzb : preview;
  const { syncedAt, available } = snapshot;
  const quotes = account?.quoteValuation;
  const asset = snapshot.asset;
  const market = snapshot.market;
  const broker = snapshot.brokerNamed ? "华林证券 · 普通账户" : "普通股票账户";
  const issue = account ? tzzbIssueFromDiagnosticCode(account.sync.diagnostic?.code) : connectionIssue;
  const stale = issue === "stale" || tzzbPriorDay(snapshot, attemptAt);
  const status = account && sourceSyncStatus(account);
  const recovery = account && status && sourceRecoveryAction(account);
  const action = recovery?.href && <VibeLink href={recovery.href} variant="text" size="compact">{recovery.label}</VibeLink>;
  const needsAuthorization = issue === "reauthorize" || issue === "mismatch";
  return <>
    {status && issue !== "stale" && <VibeNotice role="alert" tone={status.tone} actions={action}>
      {status.label}
    </VibeNotice>}
    <header className="tzzb-balance-header">
      <div className="slim-row">
        <div className="slim-actions">
          {account ? <h1><SourceSymbol source={account} />同花顺 <small>{broker}</small></h1>
            : <h2><SourceSymbol source={{ kind: "plugin:tzzb" }} />{broker}</h2>}
          {stale && <span className="tzzb-stale" role="status"><VibeIcon name="clock" still />账本待更新</span>}
          {switcher}
        </div>
        <small>{syncedAt ? <>同花顺同步于 <time dateTime={new Date(syncedAt).toISOString()}>
          {formatShanghaiDateTime(new Date(syncedAt))}
        </time><span className="tzzb-zone">（北京时间）</span></> : "同花顺未提供有效同步时间"}</small>
      </div>
      {stale && <div className="tzzb-update">
        总资产按原账本保留，持仓和资金沿用上次同步数据。
        <VibeDisclosure summary="如何更新">
          在手机投资账本同步并上传到电脑端，{account
            ? "再到同花顺连接页" : <>再点<span className="tzzb-action-location">右上角</span></>}
          <span className="tzzb-action-name">{needsAuthorization ? "「重新授权」" : "「重新读取」"}。</span>
        </VibeDisclosure>
        {issue === "stale" && action}
      </div>}
      {account && <small>{quoteNote(account)}</small>}
    </header>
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
