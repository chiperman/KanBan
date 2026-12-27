"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { TzzbBalances } from "./tzzb-balances";
import { VibeDialog } from "./vibe/vibe-dialog";
import { useTzzbConnection } from "./tzzb-connection";
import {
  previewIssues, type TzzbSnapshot, type TzzbStatus,
} from "@/shared/tzzb-preview";
import { formatAssetQuantity, formatRecordedAmount } from "./asset-price-display";
import { share } from "./holdings/model";
import { PositionAmount } from "./holdings/table";
import type { ProfitColorScheme } from "./profit-color-scheme";
import { formatShanghaiDateTime } from "./shanghai-date-time";
import { VibeButton, VibeLink } from "./vibe/vibe-button";
import { VibeIcon } from "./vibe/vibe-icon";
import { VibeNotice } from "./vibe/vibe-notice";
import { useWorkbenchDisplayPreferences } from "./workbench-display-preferences";
import { WorkbenchPageHeader } from "./workbench-page-header";

const management = "https://tzzb.10jqka.com.cn/pc/index.html#/mcpConnect";

function Holdings({ snapshot, scheme, connection }: {
  snapshot: TzzbSnapshot;
  scheme: ProfitColorScheme;
  connection?: TzzbStatus;
}) {
  const { showSensitiveInfo: visible } = useWorkbenchDisplayPreferences();
  const masked = "••••••";
  const { holdings, asset } = snapshot;
  return (
    <section className="slim-section slim-enter tzzb-details" aria-label="持仓预览" data-agent-hidden="">
      <TzzbBalances snapshot={snapshot} readAt={connection?.issue ? null : connection?.readAt} />
      <div className="slim-row">
        <h2>持仓明细 <small>{holdings.length} 项</small></h2>
        <small role="status">市值核对一致{!connection && " · 本次授权已撤销"}</small>
      </div>
      <div className="slim-table-wrap" role="region" aria-label="持仓明细表" tabIndex={0}>
        <table className="slim-table tzzb-table" aria-label="持仓明细">
          <thead><tr>
            {["证券 / 代码", "持有数量", "成本价", "现价", "持有盈亏", "市值 · CNY", "占总资产"].map(label =>
              <th scope="col" key={label}>{label}</th>)}
          </tr></thead>
          <tbody>{holdings.map(row => (
            <tr key={row.code}>
              <td>{visible ? <>{row.name ?? row.code}{row.name && <><br /><small>{row.code}</small></>}</> : masked}</td>
              <td className="slim-quantity">{visible ? formatAssetQuantity(row.quantity) : masked}</td>
              <td className="slim-quantity">{!visible ? masked : row.cost === null ? "—" : formatRecordedAmount(row.cost)}</td>
              <td className="slim-quantity">{visible ? formatRecordedAmount(row.price) : masked}</td>
              <td><PositionAmount visible={visible} value={row.profit} scheme={scheme} /></td>
              <td><PositionAmount visible={visible} value={row.value} /></td>
              <td className="slim-quantity">{visible ? share(row.value, asset)?.label ?? "—" : masked}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {!connection && <small>仅在本页预览，未计入 KanBan 资产。离开或刷新页面后清除。</small>}
    </section>
  );
}

const time = (ms: number) => formatShanghaiDateTime(new Date(ms));

function ConnectionInfo({ status }: { status: TzzbStatus }) {
  return <footer className="slim-section tzzb-details">
    {status.issue && <VibeNotice role="alert" tone="warning">{previewIssues[status.issue]}
      {status.snapshot && " 当前保留上次验证通过的数据。"}
    </VibeNotice>}
    <div className="slim-row">
      <div className="slim-actions">
        <strong>{status.running === "sync" ? "正在同步" : status.nextReadAt ? "自动同步已开启" : "自动同步已暂停"}</strong>
        {status.readAt && <small>KanBan 读取于 {time(status.readAt)}</small>}
        {status.nextReadAt && <small>下次读取 {time(status.nextReadAt)}</small>}
      </div>
      <VibeLink href={management} target="_blank" rel="noopener noreferrer" variant="text" size="compact">
        授权管理<VibeIcon name="arrow-up-right" />
      </VibeLink>
    </div>
    <div className="slim-actions">
      <small>{status.renewedAt ? "访问令牌刷新于 " + time(status.renewedAt) : "尚未刷新访问令牌"}</small>
      {status.refreshUntil && <small>授权有效至 {time(status.refreshUntil)}，到期需重新确认</small>}
      <small>仅用于本地当前资产展示，未写入账本。</small>
    </div>
  </footer>;
}

export function TzzbPreview({ scheme }: { scheme: ProfitColorScheme }) {
  const { state, pending, mode, start, clear, perform } = useTzzbConnection();
  const from = useSearchParams().get("from");
  const backLink = from === "assets" ? { label: "返回资产", href: "/assets" } :
    from === "sources" ? { label: "返回来源对账", href: "/asset-sources" } :
      { label: "返回插件市场", href: "/settings?view=plugins" };
  const [confirm, setConfirm] = useState(false);
  const busy = state.phase === "opening" || state.phase === "waiting" || state.phase === "finishing";
  const status = state.phase === "connected" ? state.status : null;
  const working = !!pending || !!status?.running;
  const syncBlocked = status && !status.nextReadAt && !status.running && status.issue !== "connection";
  return (
    <>
      <WorkbenchPageHeader title="同花顺投资账本"
        backLink={backLink}
        actions={status ? <>
          <VibeButton type="button" variant="text" disabled={working} onClick={() => setConfirm(true)}>断开连接</VibeButton>
          <VibeButton type="button" disabled={working || !!syncBlocked} onClick={() => void perform("sync")}>
            <VibeIcon name="refresh" />{pending === "sync" || status.running === "sync" ? "读取中…" : "重新读取"}
          </VibeButton>
        </> : state.phase === "result" ? <>
          <VibeButton type="button" variant="text" onClick={clear}>清除预览</VibeButton>
          <VibeButton type="button" onClick={() => start("preview")}><VibeIcon name="refresh" />重新授权读取</VibeButton>
        </> : <VibeLink href={management} target="_blank" rel="noopener noreferrer" variant="text">
          授权管理<VibeIcon name="arrow-up-right" />
        </VibeLink>}
      />
      {status ? <>
        {status.snapshot && <Holdings snapshot={status.snapshot} scheme={scheme} connection={status} />}
        <ConnectionInfo status={status} />
        {confirm && <VibeDialog alert title="断开同花顺连接？" titleId="tzzb-disconnect"
          description="停止自动同步，撤销同花顺授权，删除本机加密凭证并清除预览。已有账本不受影响。"
          onClose={() => setConfirm(false)} pending={pending === "disconnect"}
          actions={<>
            <VibeButton type="button" variant="text" disabled={pending === "disconnect"} onClick={() => setConfirm(false)}>取消</VibeButton>
            <VibeButton type="button" tone="danger" disabled={working} data-agent-confirm="撤销同花顺授权并删除本机连接"
              onClick={() => void perform("disconnect").finally(() => setConfirm(false))}>
              {pending === "disconnect" ? "正在断开…" : "确认断开"}
            </VibeButton>
          </>} />}
      </> : state.phase === "result" ? <Holdings snapshot={state.snapshot} scheme={scheme} /> :
        state.phase === "loading" ? <p className="slim-empty" role="status">正在检查本机授权…</p> :
        <section className="slim-section tzzb-connect" aria-label="同花顺授权">
          <h2>同花顺持仓与资金</h2>
          <p>同花顺的只读授权覆盖电脑端全部已同步账户。KanBan 只查询华林普通账户的持仓与资金，不写入账本。若唯一的普通账户未标注券商，继续即确认它属于华林证券。</p>
          <p>自动同步会在本机加密保存授权，30 天后需重新确认。开发服务运行时，关闭浏览器也会定期读取同花顺已有的数据。单次预览会在读取后撤销授权。</p>
          {state.phase === "error" && <VibeNotice role="alert" tone={state.issue === "cancelled" ? "info" : "error"}>
            {previewIssues[state.issue]}
          </VibeNotice>}
          {busy && <p role="status">
            {state.phase === "opening" ? "正在准备本机授权…" : state.phase === "finishing" ?
              (mode === "connect" ? "正在核对持仓并加密保存授权…" : "正在读取持仓、核对市值并撤销令牌…") : state.link ?
                "浏览器拦截了新窗口，请点击下方链接继续。" : "请在同花顺页面确认只读授权，完成后本页会自动显示结果。"}
          </p>}
          <div className="slim-actions">
            {state.phase === "waiting" && state.link && <VibeLink href={state.link} target="_blank" rel="noopener noreferrer" variant="primary">
              打开同花顺授权页<VibeIcon name="arrow-up-right" />
            </VibeLink>}
            {busy ? <VibeButton type="button" disabled={state.phase === "finishing"} onClick={clear}>取消授权</VibeButton> :
              state.phase === "error" && (state.issue === "busy" || state.issue === "storage") ?
                <VibeButton type="button" onClick={() => void perform("status")}>重新检查连接</VibeButton> :
                <>
                  <VibeButton type="button" variant="primary" data-agent-confirm="在本机加密保存同花顺只读授权并开启自动同步"
                    onClick={() => start("connect")}>开启自动同步<VibeIcon name="arrow-up-right" /></VibeButton>
                  <VibeButton type="button" onClick={() => start("preview")}>单次预览</VibeButton>
                </>}
          </div>
          <small>只同意 tools.read。自动同步使用 KanBan TZZB Local，单次预览使用 KanBan TZZB Preview。</small>
        </section>}
    </>
  );
}
