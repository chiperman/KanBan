"use client";

import type { TzzbAccount, TzzbBalance } from "@/shared/tzzb-assets";
import { needsTzzbAuthorization, previewIssues } from "@/shared/tzzb-preview";
import { tzzbTotals } from "@/domain/tzzb-totals";
import { formatAssetQuantity, formatRecordedAmount } from "./asset-price-display";
import { formatShanghaiDateTime } from "./shanghai-date-time";
import { useTzzbConnection } from "./tzzb-connection";
import { VibeButton, VibeLink } from "./vibe/vibe-button";
import { VibeDisclosure } from "./vibe/vibe-disclosure";

function money(value: string | null, currency: string | null) {
  return value === null ? "缺失" : formatRecordedAmount(value) + " " + (currency ?? "币种缺失");
}

function dated(value: string | null, today: string) {
  return value ? value + (value.slice(0, 10) < today ? " · 已过期" : "") : "日期缺失";
}

function Holdings({ data, today }: { data: TzzbBalance; today: string }) {
  const { currency, holdings } = data;
  return <div className="slim-section">
    <div className="slim-actions">
      <span>现金余额 {money(data.cash, currency)}</span>
      <span>可用资金 {money(data.available, currency)}</span>
      <span>持仓市值 {money(data.market, currency)}</span>
      {data.liability !== null && <span>负债 {money(data.liability, currency)}</span>}
    </div>
    <small>来源同步 {dated(data.uploaded, today)} · 估值 {dated(data.date, today)} · KanBan 读取 {formatShanghaiDateTime(new Date(data.readAt))}</small>
    {data.partial && <small>持仓明细不完整，部分记录缺失、无效或重复。</small>}
    {!holdings ? <span>未提供持仓明细</span> : !holdings.length ?
      <span>{data.partial ? "没有可核对的持仓" : "来源返回空持仓"}</span> :
      <div className="slim-table-wrap">
        <table className="slim-table" aria-label="持仓明细">
          <thead><tr><th>持仓</th><th>数量</th><th>单价</th><th>市值</th><th>币种</th><th>估值日期</th></tr></thead>
          <tbody>{holdings.map(row => <tr key={row.code + "/" + row.currency}>
            <td>{row.name} {row.code}</td>
            <td>{row.quantity === null ? "缺失" : formatAssetQuantity(row.quantity)}</td>
            <td>{row.price === null ? "缺失" : formatAssetQuantity(row.price)}</td>
            <td>{row.value === null ? "缺失" : formatRecordedAmount(row.value)}</td>
            <td>{row.currency ?? "缺失"}</td>
            <td>{dated(row.date, today)}</td>
          </tr>)}</tbody>
        </table>
      </div>}
  </div>;
}

const accountIssues = {
  missing: "账户总额缺失", unsupported: "当前工具不支持此账户", failed: "读取失败",
  incomplete: "本次数据不完整", unlisted: "本次未确认账户",
  mismatch: "响应账户不符，已丢弃", older: "来源日期倒退",
};

function Account({ account, today, visible, number }: {
  account: TzzbAccount; today: string; visible: boolean; number: number;
}) {
  const { name, issue, kind, balance } = account;
  const old = issue && balance && (issue !== "missing" || balance.total !== null);
  const summary = <>
    <strong>{name || kind + " " + number}</strong>
    {name && <small>{kind}</small>}
    {balance && !balance.confirmed && <small>账户标识未回传</small>}
    {issue && <small>{accountIssues[issue]}{old && " · 上次快照"}</small>}
    {balance && <small>{balance.date ? "估值 " : "来源同步 "}{dated(balance.date ?? balance.uploaded, today)}</small>}
    <span>{!visible ? "••••" : balance ? money(balance.total, balance.currency) : "—"}</span>
  </>;
  return visible && balance ?
    <VibeDisclosure className="tzzb-assets__account" summary={summary}>
      <Holdings data={balance} today={today} />
    </VibeDisclosure> : <div className="tzzb-assets__summary">{summary}</div>;
}

export function TzzbOverview({ today, visible }: { today: string; visible: boolean }) {
  const { state, pending, perform } = useTzzbConnection();
  if (state.phase !== "connected") return null;
  const { assets, running, issue } = state.status;
  const renew = needsTzzbAuthorization(issue);
  const totals = visible && !issue && assets && tzzbTotals(assets, today);
  const busy = pending === "sync" || running === "sync";
  return <section aria-label="同花顺投资账本" className="slim-section tzzb-assets">
    <div className="slim-row">
      <h2>同花顺投资账本<small>单独展示，未计入组合总额</small></h2>
      <div className="slim-actions">
        <VibeLink href="/asset-sources/tzzb" prefetch={false} variant="text">{renew ? "重新授权" : "管理连接"}</VibeLink>
        {!renew && issue !== "storage" && issue !== "revokeLocal" &&
          <VibeButton type="button" variant="outline" disabled={busy || !!running} onClick={() => void perform("sync")}>
            {busy ? "同步中…" : "同步资产"}
          </VibeButton>}
      </div>
    </div>
    {issue && <small role="status">{previewIssues[issue]}{assets && " 以下为上次快照。"}</small>}
    {!assets && !issue && <small role="status">{busy ? "正在读取账户…" : "尚未同步，点击「同步资产」读取全部账户。"}</small>}
    {assets?.issue && <small role="status">{assets.issue === "partial" ? "部分账户无法确认或可能重复，未汇总。" :
      assets.issue === "unsupported" ? "当前 MCP 不支持全部账户查询。" : "未能读取账户列表，请重试。"}
      {assets.issue !== "partial" && assets.accounts.length > 0 && " 以下为上次快照。"}</small>}
    {assets && !assets.issue && !assets.accounts.length && <small>未发现账户，请先在同花顺同步电脑端数据。</small>}
    {assets && assets.accounts.length > 1 && !totals && visible && !issue && !assets.issue &&
      <small>账户、原币总额或当日估值日期未全部确认，暂不汇总。</small>}
    {totals && <div className="slim-actions">账户总资产{Array.from(totals, ([unit, value]) =>
      <strong key={unit}>{money(value, unit)}</strong>)}</div>}
    {assets?.accounts.map((account, i) =>
      <Account key={account.key} account={account} number={i + 1} today={today} visible={visible} />)}
  </section>;
}
