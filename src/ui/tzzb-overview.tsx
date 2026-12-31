"use client";

import type { TzzbAccount, TzzbBalance } from "@/shared/tzzb-assets";
import { needsTzzbAuthorization, previewIssues, tzzbEntry } from "@/shared/tzzb-preview";
import { tzzbTotals } from "@/domain/tzzb-totals";
import { formatAssetQuantity, formatRecordedAmount } from "./asset-price-display";
import { SourceSymbol } from "./source-symbol";
import { VibeStatusTag } from "./vibe/vibe-data-instrument";
import { formatShanghaiDateTime, formatShanghaiShortDateTime } from "./shanghai-date-time";
import { useTzzbConnection } from "./tzzb-connection";
import { VibeButton, VibeLink } from "./vibe/vibe-button";
import { VibeDisclosure } from "./vibe/vibe-disclosure";

function money(value: string | null, currency: string | null) {
  return value === null ? "缺失" : formatRecordedAmount(value) + " " + (currency ?? "币种缺失");
}

function dated(value: string, today: string) {
  return value + (value.slice(0, 10) < today ? " · 已过期" : "");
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
    <small>KanBan 读取 {formatShanghaiDateTime(new Date(data.readAt))}</small>
    {data.partial && !!holdings?.length && <small>持仓明细未能完整核对。</small>}
    {!holdings ? <span>{data.partial ? "持仓明细格式异常或缺失" : "未提供持仓明细"}</span> : !holdings.length ?
      <span>{data.partial ? "没有可核对的持仓" : "来源返回空持仓"}</span> :
      <div className="slim-table-wrap">
        <table className="slim-table" aria-label="持仓明细">
          <thead><tr><th>持仓</th><th>数量</th><th>单价</th><th>市值</th><th>币种</th>{showDates && <th>估值日期</th>}</tr></thead>
          <tbody>{holdings.map(row => <tr key={row.code + "/" + row.currency}>
            <td>{row.name} {row.code}</td>
            <td>{row.quantity === null ? "缺失" : formatAssetQuantity(row.quantity)}</td>
            <td>{row.price === null ? "缺失" : formatAssetQuantity(row.price)}</td>
            <td>{row.value === null ? "缺失" : formatRecordedAmount(row.value)}</td>
            <td>{row.currency ?? "缺失"}</td>
            {showDates && <td>{row.date ? dated(row.date, today) : "—"}</td>}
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

function Account({ account, today, visible, number, expanded }: {
  account: TzzbAccount; today: string; visible: boolean; number: number; expanded: boolean;
}) {
  const { name, issue, kind, balance } = account;
  const old = issue && balance && (issue !== "missing" || balance.total !== null);
  const summary = <>
    <strong>{visible && name || kind + " " + number}</strong>
    {visible && name && <small>{kind}</small>}
    {visible && balance && !balance.confirmed && <small>按指定账户查询，来源未回传账号</small>}
    {visible && (balance?.defaulted || balance?.holdings?.some(row => row.defaulted)) && <small>A 股默认人民币</small>}
    {issue && <small>{accountIssues[issue]}{old && " · 上次快照"}</small>}
    {balance?.date && <small>估值 {dated(balance.date, today)}</small>}
    {balance && <small>{balance.uploaded ? "同花顺同步 " + dated(balance.uploaded, today) : "同花顺同步时间未知"}</small>}
    <span>{!visible ? "••••" : balance ? money(balance.total, balance.currency) : "—"}</span>
  </>;
  return visible && balance ?
    <VibeDisclosure defaultOpen={expanded} className="tzzb-assets__account" summary={summary}>
      <Holdings data={balance} today={today} />
    </VibeDisclosure> : <div className="tzzb-assets__summary">{summary}</div>;
}

type Connection = ReturnType<typeof useTzzbConnection>;

function Controls({ connection }: { connection: Connection }) {
  const { state, pending, perform } = connection;
  const status = state.phase === "connected" ? state.status : null;
  const issue = status?.issue;
  const renew = needsTzzbAuthorization(issue ?? null);
  const busy = pending === "sync" || status?.running === "sync";
  return <>
    {status && !renew && issue !== "storage" && issue !== "revokeLocal" &&
      <VibeButton type="button" size="compact" variant="outline" disabled={busy || !!status.running} onClick={() => void perform("sync")}>
        {busy ? "同步中…" : "同步资产"}
      </VibeButton>}
    <VibeLink href="/asset-sources/tzzb" prefetch={false} size="compact" variant="text">{renew ? "重新授权" : "管理连接"}</VibeLink>
  </>;
}

export const tzzbName = "同花顺 TZZB";
export const tzzbHref = "/assets?query=TZZB";

export function TzzbSourceRow({ connection }: { connection: Connection }) {
  const { state } = connection;
  if (state.phase === "idle") return null;
  const status = state.phase === "connected" ? state.status : null;
  const assets = status?.assets;
  const problem = state.phase === "error" ? state.issue : status?.issue;
  const issue = problem ? previewIssues[problem] : assets?.issue ? listingIssues[assets.issue] :
    assets?.accounts.some(a => a.issue || a.balance?.partial) ? "部分账户数据不完整" : null;
  return <tr>
    <td data-label="账户"><VibeLink variant="text" className="source-directory__name" href={tzzbHref} prefetch={false}>
      <SourceSymbol source={{ kind: "plugin:tzzb" }} /><span>{tzzbName}<small>{assets ? assets.accounts.length + " 个账户" : "投资账本"}</small></span>
    </VibeLink></td>
    <td data-label="数据来源">MCP<small>按需同步 · 只读</small></td>
    <td data-label="连接状态"><VibeStatusTag tone={issue ? "warning" : "muted"}>
      {status ? tzzbEntry(status).label : "连接异常"}</VibeStatusTag>
      <small role="status">{issue ?? (!assets && "尚未同步")}</small></td>
    <td data-label="账户总额"><VibeLink variant="text" href={tzzbHref} prefetch={false}>按原币查看</VibeLink>
      <small>未计入组合</small></td>
    <td data-label="变动金额">—</td>
    <td data-label="最近更新">{assets ? <>{formatShanghaiShortDateTime(new Date(assets.readAt))}<small>最近读取</small></> : "—"}</td>
    <td data-label="历史覆盖">仅本机快照</td>
    <td data-label="操作"><div className="source-directory__actions"><Controls connection={connection} /></div></td>
  </tr>;
}

export function TzzbOverview({ today, visible }: { today: string; visible: boolean }) {
  const connection = useTzzbConnection();
  return <TzzbAccounts connection={connection} today={today} visible={visible} />;
}

export function TzzbAccounts({ connection, today, visible, mode, accounts }: {
  connection: Connection; today: string; visible: boolean;
  mode?: "accounts" | "assets"; accounts?: TzzbAccount[];
}) {
  const { state, pending } = connection;
  if (state.phase === "idle") return null;
  if (state.phase === "error") return <div className="slim-row" role="status">
    {tzzbName} · {previewIssues[state.issue]}<Controls connection={connection} />
  </div>;
  const { assets, running, issue } = state.status;
  const rows = accounts ?? assets?.accounts ?? [];
  const full = assets && rows.length === assets.accounts.length && rows.every((a, i) => a === assets.accounts[i]);
  const totals = visible && !issue && full && tzzbTotals(assets, today);
  const busy = pending === "sync" || running === "sync";
  return <section aria-label="同花顺投资账本" className="slim-section tzzb-assets">
    <div className="slim-row">
      <h2>{tzzbName}<small>原币 · 未计入组合总额</small></h2>
      <div className="slim-actions"><Controls connection={connection} /></div>
    </div>
    {issue && <small role="status">{previewIssues[issue]}{assets && " 以下为上次快照。"}</small>}
    {!assets && !issue && <small role="status">{busy ? "正在读取账户…" : "尚未同步，点击「同步资产」读取全部账户。"}</small>}
    {assets?.issue && <small role="status">账户发现 · {listingIssues[assets.issue]}。
      {assets.issue !== "partial" && assets.accounts.length > 0 && " 以下为上次快照。"}</small>}
    {assets && !assets.issue && !assets.accounts.length && <small>未发现账户，请先打开同花顺投资账本 App 同步，再点「同步资产」。</small>}
    {rows.some(a => a.balance?.uploaded && a.balance.uploaded.slice(0, 10) < today) &&
      <small>请先打开同花顺投资账本 App 更新数据，再点「同步资产」。</small>}
    {assets && !full && <small>账户余额和市值均为整户数据，持仓按筛选条件展示。</small>}
    {full && rows.length > 1 && !totals && visible && !issue && !assets.issue &&
      <small>账户、原币总额或当日估值日期未全部确认，暂不汇总。</small>}
    {totals && <div className="slim-actions">账户总资产{Array.from(totals, ([unit, value]) =>
      <strong key={unit}>{money(value, unit)}</strong>)}</div>}
    {rows.map(account =>
      <Account key={account.key} account={account} number={assets!.accounts.findIndex(row => row.key === account.key) + 1} today={today} visible={visible} expanded={mode === "assets"} />)}
  </section>;
}
