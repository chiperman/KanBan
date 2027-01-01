"use client";

import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible";
import { Popover, PopoverClose, PopoverContent, PopoverTitle, PopoverTrigger } from "@ui-sdk/react/popover";
import type { TzzbAccount, TzzbBalance, TzzbHolding } from "@/shared/tzzb-assets";
import { needsTzzbAuthorization, previewIssues, tzzbEntry, type TzzbStatus } from "@/shared/tzzb-preview";
import { localScopeLabel } from "@/domain/current-portfolio";
import { tzzbTotals } from "@/domain/tzzb-totals";
import { formatAssetQuantity, formatRecordedAmount } from "./asset-price-display";
import { SourceSymbol } from "./source-symbol";
import { VibeStatusTag } from "./vibe/vibe-data-instrument";
import { formatShanghaiDateTime, formatShanghaiShortDateTime } from "./shanghai-date-time";
import { useTzzbConnection } from "./tzzb-connection";
import { VibeButton, VibeButtonSurface, VibeLink } from "./vibe/vibe-button";
import { VibeIcon } from "./vibe/vibe-icon";

function money(value: string | null, currency: string | null) {
  return value === null ? "—" : formatRecordedAmount(value) + " " + (currency ?? "币种未知");
}

export function Details({ title, messages }: { title: string; messages: string[] }) {
  if (!messages.length) return null;
  return <Popover>
    <PopoverTrigger aria-label={title + "的数据说明"} render={
      <VibeButtonSurface size="compact" variant="text" shape="square" className="tzzb-assets__info">
        <VibeIcon name="info" still />
      </VibeButtonSurface>
    } />
    <PopoverContent className="asset-refresh-popover tzzb-assets__details" align="start" sideOffset={6} collisionPadding={12}>
      <header className="asset-refresh-popover__heading">
        <PopoverTitle>{title}</PopoverTitle>
        <PopoverClose aria-label="关闭说明" render={<VibeButtonSurface variant="text" size="compact" shape="square">
          <VibeIcon name="close" />
        </VibeButtonSurface>} />
      </header>
      {messages.map(message => <p key={message}>{message}</p>)}
    </PopoverContent>
  </Popover>;
}

function stale(value: string | null, today: string) {
  return !!value && value.slice(0, 10) < today;
}

export function holdingDetails(row: TzzbHolding, today: string) {
  const missing = [];
  if (row.quantity === null) missing.push("数量");
  if (row.price === null) missing.push("单价");
  if (row.value === null) missing.push("市值");
  if (!row.currency) missing.push("币种");
  const messages = [];
  if (missing.length) messages.push("同花顺未提供" + missing.join("、") + "。缺失项用「—」表示。");
  if (stale(row.date, today)) messages.push("持仓估值已过期，估值日期为 " + row.date + "。");
  return messages;
}

function Holdings({ data, today }: { data: TzzbBalance; today: string }) {
  const { currency, holdings } = data;
  const showDates = holdings?.some(row => row.date);
  return <div className="slim-section">
    <div className="slim-actions">
      {data.cash !== null && <span>现金余额 {money(data.cash, currency)}</span>}
      <span>可用资金 {money(data.available, currency)}</span>
      <span>持仓市值 {money(data.market, currency)}</span>
      {data.liability !== null && <span>负债 {money(data.liability, currency)}</span>}
    </div>
    <small>KanBan 读取 {formatShanghaiDateTime(new Date(data.readAt))}
      {(data.defaulted || holdings?.some(row => row.defaulted)) && " · 看板默认人民币"}
    </small>
    {!holdings ? <span>{data.partial ? "持仓明细格式异常或缺失" : "未提供持仓明细"}</span> : !holdings.length ?
      <span>{data.partial ? "没有可核对的持仓" : "来源返回空持仓"}</span> :
      <div className="slim-table-wrap">
        <table className="slim-table" aria-label="持仓明细">
          <thead><tr><th>持仓</th><th>数量</th><th>单价</th><th>市值</th><th>币种</th>{showDates && <th>估值日期</th>}</tr></thead>
          <tbody>{holdings.map(row => <tr key={row.code + "/" + row.currency}>
            <td><span className="tzzb-assets__label">{row.name} {row.code}
              <Details title={[row.name, row.code].filter(Boolean).join(" ")} messages={holdingDetails(row, today)} />
            </span></td>
            <td>{row.quantity === null ? "—" : formatAssetQuantity(row.quantity)}</td>
            <td>{row.price === null ? "—" : formatAssetQuantity(row.price)}</td>
            <td>{row.value === null ? "—" : formatRecordedAmount(row.value)}</td>
            <td>{row.currency ?? "—"}</td>
            {showDates && <td>{row.date ?? "—"}</td>}
          </tr>)}</tbody>
        </table>
      </div>}
  </div>;
}

const blocked = {
  absent: "本次 MCP 目录未列出此工具",
  duplicate: "工具重复声明，已停止调用",
  purpose: "工具用途未通过只读校验",
  hints: "工具读写提示冲突，已停止调用",
  schema: "工具参数与已核实的接口不符",
  unsupported: "上次未确认工具能力，请重新同步",
};

const listingIssues = {
  ...blocked,
  scope: "未声明可识别的账户范围（all、stock 或 fund）",
  format: "返回的账户列表格式无法识别",
  failed: "账户列表读取失败，请重试",
  partial: "账户范围不完整或标识冲突，未汇总",
};

const accountIssues = {
  ...blocked,
  missing: "账户总额缺失", failed: "读取失败",
  conflict: "账户信息或币种冲突", incomplete: "本次数据不完整", unlisted: "本次未确认账户",
  mismatch: "响应账户不符，已丢弃", older: "来源日期倒退",
};

function snapshotNotice(status: TzzbStatus) {
  const issue = status.assets?.issue;
  if (status.paused) return "来源已断开，显示上次同步的本机快照。";
  if (status.issue) return previewIssues[status.issue] + " 当前显示本机快照，请在来源管理核对连接。";
  // A partial directory does not invalidate the accounts that did refresh.
  if (issue && issue !== "partial") return listingIssues[issue] + "，显示上次快照。";
}

export function snapshotContext(status: TzzbStatus | null) {
  return { notice: status && snapshotNotice(status), readAt: status?.assets?.readAt };
}

function retained({ issue, balance }: TzzbAccount, snapshot: ReturnType<typeof snapshotContext>) {
  return !!balance && (!!issue && issue !== "missing" || balance.readAt !== snapshot.readAt);
}

export function accountDetails(account: TzzbAccount, today: string, snapshot: ReturnType<typeof snapshotContext>, includeHoldings = true) {
  const { issue, balance } = account;
  const { notice } = snapshot;
  const messages = notice ? [notice] : [];
  if (issue) messages.push(accountIssues[issue] + (retained(account, snapshot) ? "，显示上次快照。" : "。"));
  if (issue === "failed") messages.push("请检查网络和授权后重新同步。");
  if (!balance) return messages;
  if (stale(balance.uploaded, today)) {
    messages.push("同花顺上次同步于 " + balance.uploaded + "。请先在投资账本 App 更新，再到来源管理点「同步资产」。");
  } else if (!balance.uploaded) messages.push("同花顺未提供同步时间。");
  const gaps = [];
  if (stale(balance.date, today) && !stale(balance.uploaded, today)) gaps.push("账户估值已过期");
  else if (!balance.date) gaps.push("缺少账户估值日期");
  if (!balance.confirmed) gaps.push("逐户查询未回传账号");
  if (!balance.currency) gaps.push("币种未知");
  if (balance.partial) gaps.push("持仓未能完整核对");
  if (includeHoldings) {
    if (!balance.holdings) messages.push("同花顺未提供可用的持仓明细。");
    const expired = balance.holdings?.filter(row => stale(row.date, today));
    if (expired?.length) {
      const names = expired.slice(0, 3).map(h => [h.name, h.code].filter(Boolean).join(" ")).join("、");
      messages.push(names + (expired.length > 3 ? " 等 " + expired.length + " 项" : "") + " 持仓估值已过期。");
    }
    const missingPrices = balance.holdings?.filter(row => row.price === null);
    if (missingPrices?.length) messages.push(missingPrices.length === 1 ?
      (missingPrices[0].name || missingPrices[0].code) + " 缺少单价。" : missingPrices.length + " 项持仓缺少单价。");
  }
  if (gaps.length) messages.push(gaps.join("，") + "，未参与账户汇总。");
  const missing = [];
  if (balance.available === null) missing.push("可用资金");
  if (balance.market === null) missing.push("账户持仓总市值");
  if (missing.length) messages.push("同花顺未提供" + missing.join("、") + "。");
  return messages;
}

function Account({ account, today, visible, number, snapshot }: {
  account: TzzbAccount; today: string; visible: boolean; number: number; snapshot: ReturnType<typeof snapshotContext>;
}) {
  const { name, kind, balance } = account;
  const old = retained(account, snapshot);
  const title = visible && name || kind + " " + number;
  const summary = <div className="tzzb-assets__summary">
    <span className="tzzb-assets__label">
      {visible && balance ? <CollapsibleTrigger className="vibe-disclosure__trigger">
        <span className="vibe-disclosure__arrow" aria-hidden="true" /> <strong>{title}</strong>
      </CollapsibleTrigger> : <strong>{title}</strong>}
      {visible && <Details title={title} messages={accountDetails(account, today, snapshot)} />}
    </span>
    {visible && name && <small>{kind}</small>}
    <small>{localScopeLabel(account, today)}</small>
    {visible && old && <small>上次快照</small>}
    {visible && !old && balance && (stale(balance.uploaded, today) || stale(balance.date, today)) && <small>已过期</small>}
    {visible && balance?.date && <small>估值 {balance.date}</small>}
    {visible && balance?.uploaded && <small>同花顺同步 {balance.uploaded}</small>}
    <span>{!visible ? "••••" : balance ? money(balance.total, balance.currency) : "—"}</span>
  </div>;
  if (!visible || !balance) return summary;
  return <Collapsible className="tzzb-assets__account">
    {summary}
    <CollapsiblePanel className="vibe-disclosure__panel" keepMounted>
      <Holdings data={balance} today={today} />
    </CollapsiblePanel>
  </Collapsible>;
}

type Connection = ReturnType<typeof useTzzbConnection>;

export function TzzbSyncButton({ connection, compact }: { connection: Connection; compact?: boolean }) {
  const { state, pending, perform } = connection;
  const status = state.phase === "connected" ? state.status : null;
  const issue = status?.issue;
  const renew = needsTzzbAuthorization(issue ?? null);
  const busy = pending === "sync" || status?.running === "sync";
  return <>
    {status && !status.cleanupPending && !status.snapshotInvalid && !status.paused && !renew && issue !== "storage" && issue !== "revokeLocal" &&
      <VibeButton type="button" size="compact" variant={compact ? "text" : "outline"} title="同步此授权下的全部账户，包括股票历史与流水"
        disabled={busy || !!status.running} onClick={() => void perform("sync")}>
        {compact && <VibeIcon name="refresh" />}{busy ? "同步中…" : "同步资产"}
      </VibeButton>}
  </>;
}

function Controls({ connection }: { connection: Connection }) {
  return <>
    <TzzbSyncButton connection={connection} />
    <VibeLink href="/asset-sources/tzzb?from=sources" prefetch={false} size="compact" variant="text" aria-label="管理 同花顺 TZZB">管理</VibeLink>
  </>;
}

export const tzzbName = "同花顺 TZZB";
export const tzzbHref = "/assets?provider=tzzb";

export function TzzbEmpty({ connection }: { connection: Connection }) {
  const { state } = connection;
  const assets = state.phase === "connected" ? state.status.assets : undefined;
  const message = state.phase === "error" ? "同花顺本机快照读取失败" :
    state.phase === "connected" && state.status.issue ? previewIssues[state.status.issue] :
    assets?.issue ? listingIssues[assets.issue] : assets ? "同花顺本次未返回账户" : "暂无同花顺账户快照";
  return <p className="slim-empty" role="status">{message}。请在<VibeLink href="/asset-sources" variant="text">来源管理</VibeLink>检查连接或同步资产。</p>;
}

export function TzzbSourceRow({ connection }: { connection: Connection }) {
  const { state } = connection;
  if (state.phase === "idle") return null;
  const status = state.phase === "connected" ? state.status : null;
  const assets = status?.assets;
  const problem = state.phase === "error" ? state.issue : status?.issue;
  const issue = problem ? previewIssues[problem] : assets?.issue ? listingIssues[assets.issue] : null;
  const hasAccounts = !!assets?.accounts.length;
  const incomplete = assets?.accounts.some(row => row.issue || row.balance?.partial);
  const feedback = issue ?? (!assets ? "尚未同步" : !hasAccounts ? "未发现账户，请先在投资账本 App 同步" :
    incomplete ? "部分账户未完整更新，请查看账户说明" : null);
  return <tr>
    <td data-label="账户"><VibeLink variant="text" className="source-directory__name" href={hasAccounts ? tzzbHref : "/asset-sources/tzzb?from=sources"} prefetch={false}>
      <SourceSymbol source={{ kind: "plugin:tzzb" }} /><span>{tzzbName}<small>{assets ? assets.accounts.length + " 个账户" : "投资账本"}</small></span>
    </VibeLink></td>
    <td data-label="数据来源">MCP<small>按需同步 · 只读</small></td>
    <td data-label="连接状态"><VibeStatusTag tone={issue ? "warning" : "muted"}>
      {status ? tzzbEntry(status).label : "连接异常"}</VibeStatusTag>
      <small role="status">{feedback}</small></td>
    <td data-label="账户总额">{hasAccounts ? <VibeLink variant="text" href={tzzbHref} prefetch={false}>按原币查看</VibeLink> : "—"}
      {hasAccounts && <small>{assets.accounts.filter(row => row.portfolio?.included).length} 个选择计入</small>}</td>
    <td data-label="变动金额">—</td>
    <td data-label="最近更新">{assets ? <>{formatShanghaiShortDateTime(new Date(assets.readAt))}<small>最近读取</small></> : "—"}</td>
    <td data-label="历史覆盖">仅本机快照</td>
    <td data-label="操作"><div className="source-directory__actions"><Controls connection={connection} /></div></td>
  </tr>;
}

export function TzzbOverview({ today, visible, connection }: { today: string; visible: boolean; connection: Connection }) {
  const { state } = connection;
  if (state.phase === "error") return <div className="tzzb-assets__label">
    <VibeLink href="/asset-sources" variant="text" size="compact">{tzzbName}</VibeLink>
    <Details title={tzzbName} messages={["本机快照读取失败，请在来源管理检查连接。"]} />
  </div>;
  if (state.phase !== "connected") return null;
  const { assets, issue } = state.status;
  if (!assets?.accounts.length) return null;
  const totals = visible && !issue && tzzbTotals(assets, today);
  return <section aria-label="同花顺投资账本" className="slim-section tzzb-assets">
    <div className="slim-row">
      <h2>{tzzbName}{state.status.paused && <small>已断开</small>}</h2>
      <VibeLink href="/asset-sources/tzzb?from=sources" prefetch={false} variant="text" size="compact">账户设置</VibeLink>
      <VibeLink variant="text" size="compact" href={tzzbHref}>查看持仓<VibeIcon name="arrow-right" /></VibeLink>
    </div>
    {totals && <div className="slim-actions">全部账户原币合计{Array.from(totals, ([unit, value]) =>
      <strong key={unit}>{money(value, unit)}</strong>)}</div>}
    {assets.accounts.map((account, index) =>
      <Account key={account.key} account={account} number={index + 1} today={today} visible={visible} snapshot={snapshotContext(state.status)} />)}
  </section>;
}
