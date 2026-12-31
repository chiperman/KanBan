"use client";

import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { tzzbClientName, tzzbDiagnosticText } from "@/shared/tzzb-preview";
import { accountHref } from "./portfolio-navigation";
import { TzzbBalances } from "./tzzb-balances";
import { VibeCheckbox } from "./vibe/vibe-choice-control";
import { VibeDialog } from "./vibe/vibe-dialog";
import { useTzzbConnection } from "./tzzb-connection";
import {
  previewIssues, tzzbHoldingsIssueLabels, type TzzbIssue, type TzzbSnapshot, type TzzbStatus,
} from "@/shared/tzzb-preview";
import { formatAssetQuantity, formatRecordedAmount } from "./asset-price-display";
import { share } from "./holdings/model";
import { PositionAmount } from "./holdings/table";
import type { ProfitColorScheme } from "./profit-color-scheme";
import { formatShanghaiDateTime } from "./shanghai-date-time";
import { VibeButton, VibeLink } from "./vibe/vibe-button";
import { VibeDisclosure } from "./vibe/vibe-disclosure";
import { VibeIcon } from "./vibe/vibe-icon";
import { VibeNotice } from "./vibe/vibe-notice";
import { useWorkbenchDisplayPreferences } from "./workbench-display-preferences";
import { WorkbenchPageHeader } from "./workbench-page-header";
import { SourceFlowSteps } from "./asset-source/flow-steps";
import { SourceSymbol } from "./source-symbol";
import { TzzbGuideButton, TzzbInstructions, tzzbManagement } from "./tzzb-guide";
import { tzzbPrivateMask, tzzbPrivateText } from "./tzzb-privacy";

const clientName = tzzbClientName(process.env.NODE_ENV === "production");

function Holdings({ snapshot, scheme, connection }: {
  snapshot: TzzbSnapshot;
  scheme: ProfitColorScheme;
  connection: TzzbStatus;
}) {
  const { showSensitiveInfo: visible } = useWorkbenchDisplayPreferences();
  const { holdings, asset, holdingsCheck } = snapshot;
  const verified = holdingsCheck.status === "verified";
  return (
    <section className="slim-section slim-enter tzzb-details" aria-label="同花顺持仓与资金" data-agent-hidden="">
      <TzzbBalances snapshot={snapshot} issue={connection.issue} attemptAt={connection.lastAttemptAt ?? connection.lastSuccessfulAt} />
      <div className="slim-row">
        <h2>持仓明细 <small>{holdings.length} 项</small></h2>
        <small role="status">{!verified ? "持仓明细未通过核对" :
          connection.issue ? "沿用上次核对结果" :
            holdings.length ? "市值核对一致" : "空仓已核对"}</small>
      </div>
      {!verified && <VibeNotice tone="warning" role="alert">
        同花顺返回 {holdingsCheck.reportedRows} 行，{holdingsCheck.issues.map(issue => tzzbHoldingsIssueLabels[issue]).join("；")}。
        总资产仍按原始账本保留，持仓金额未修改，且不会用于长桥重估。请在手机投资账本同步并上传后重新读取。
      </VibeNotice>}
      <div className="slim-table-wrap" role="region" aria-label="持仓明细表" tabIndex={0}>
        <table className="slim-table tzzb-table" aria-label="持仓明细">
          <thead><tr>
            {["证券 / 代码", "持有数量", "成本价", "现价", "持有盈亏", "市值 · CNY", "占总资产"].map(label =>
              <th scope="col" key={label}>{label}</th>)}
          </tr></thead>
          <tbody>{holdings.map(row => (
            <tr key={row.code}>
              <td>{visible ? <>{row.name ?? row.code}{row.name && <><br /><small>{row.code}</small></>}</> : tzzbPrivateMask}</td>
              <td className="slim-quantity">{tzzbPrivateText(formatAssetQuantity(row.quantity), visible)}</td>
              <td className="slim-quantity">{!visible ? tzzbPrivateMask : row.cost === null ? "—" : formatRecordedAmount(row.cost)}</td>
              <td className="slim-quantity">{!visible ? tzzbPrivateMask : row.price === null ? "—" : formatRecordedAmount(row.price)}</td>
              <td><PositionAmount visible={visible} value={row.profit} scheme={scheme} /></td>
              <td><PositionAmount visible={visible} value={row.value} /></td>
              <td className="slim-quantity">{tzzbPrivateText(share(row.value, asset)?.label ?? "—", visible)}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </section>
  );
}

const time = (ms: number) => formatShanghaiDateTime(new Date(ms));
type Connection = ReturnType<typeof useTzzbConnection>;

function CheckAuthorizedApps() {
  return <VibeLink href={tzzbManagement} target="_blank" rel="noopener noreferrer" variant="text" size="compact">
    在同花顺核对已授权应用<VibeIcon name="arrow-up-right" />
  </VibeLink>;
}

function AuthorizationProgress({ connection }: { connection: Connection }) {
  const { progress, cancelAuthorization } = connection;
  if (!progress) return null;
  return <>
    <p role="status">{progress.phase === "opening" ? "正在准备授权…" :
      progress.phase === "finishing" ? "正在核对账户和持仓并保存授权…" :
      progress.link ? "浏览器拦截了新窗口，请点击下方链接继续。" :
      `请在同花顺核对 ${clientName} 和「仅限读取」，再点「同意并连接」。完成后将自动更新持仓。`}</p>
    <div className="slim-actions">
      <VibeButton type="button" variant="text" disabled={progress.phase === "finishing"} onClick={cancelAuthorization}>取消授权</VibeButton>
      {progress.phase === "waiting" && progress.link &&
        <VibeLink href={progress.link} target="_blank" rel="noopener noreferrer" variant="primary">
          打开同花顺授权页<VibeIcon name="arrow-up-right" />
        </VibeLink>}
    </div>
  </>;
}

function ConnectionFeedback({ status, connection }: { status: TzzbStatus; connection: Connection }) {
  const { authorization, progress } = connection;
  const issue = status.snapshot && status.issue === "stale" ? null : status.issue;
  if (progress) return <section className="slim-section tzzb-details"><AuthorizationProgress connection={connection} /></section>;
  return <>
    {status.previousRevocationUnconfirmed &&
      <VibeNotice role="alert" tone="warning">此前授权的撤销结果未确认。请核对多余授权，保留当前连接。<CheckAuthorizedApps /></VibeNotice>}
    {issue && authorization?.phase !== "error" && authorization?.phase !== "updated" &&
      <VibeNotice role="alert" tone="warning">{previewIssues[issue]}
      {status.snapshot && issue !== "holdingMismatch" &&
        ` 当前显示${status.lastSuccessfulAt ? " " + time(status.lastSuccessfulAt) + " 的最后成功数据" : "上次成功数据"}，并非本次核对结果。`}
      {issue === "revokeLocal" && <CheckAuthorizedApps />}
    </VibeNotice>}
    {authorization?.phase === "error" &&
      <VibeNotice role="alert" tone={authorization.issue === "cancelled" ? "info" : "warning"}
        className={authorization.diagnostic ? "tzzb-setup-failure" : undefined}>
        {authorization.issue === "cancelled" ? "已取消重新授权，原连接未更改。" : previewIssues[authorization.issue]}
        {authorization.diagnostic && <VibeDisclosure summary="详情">
          {tzzbDiagnosticText(authorization.diagnostic)}
        </VibeDisclosure>}
        {authorization.issue === "revokeLocal" && <CheckAuthorizedApps />}
      </VibeNotice>}
    {authorization?.phase === "updated" && (issue ? (
      <VibeNotice role="alert" tone="warning">授权已更新，但本次核对未完全通过：{previewIssues[issue]}</VibeNotice>
    ) : !status.previousRevocationUnconfirmed &&
      <VibeNotice role="status" tone="success">{status.issue === "stale" ? "已重新授权。" : "已重新授权，持仓和资金已更新。"}</VibeNotice>)}
  </>;
}

function ConnectionInfo({ status, reauthorize, manualOnly }: { status: TzzbStatus; reauthorize: React.ReactNode; manualOnly: boolean }) {
  const deadline = status.refreshUntil ?? status.accessUntil;
  return <footer className="slim-section tzzb-details">
    <div className="slim-row">
      <div className="slim-actions">
        <strong role="status">{status.running === "sync" ? "正在同步" : status.running === "reauthorize" ? "正在重新授权" :
          manualOnly ? "仅手动读取" : status.nextReadAt ? "自动同步已开启" : "自动同步已暂停"}</strong>
        {status.lastSuccessfulAt && <small>最后成功读取 {time(status.lastSuccessfulAt)}</small>}
        {status.lastAttemptAt && <small>最近尝试读取 {time(status.lastAttemptAt)}</small>}
        {status.nextReadAt && <small>下次读取 {time(status.nextReadAt)}</small>}
      </div>
      <div className="slim-actions">
        <TzzbGuideButton />
        {reauthorize}
      </div>
    </div>
    <div className="slim-actions">
      <small>{status.renewedAt ? "访问令牌刷新于 " + time(status.renewedAt) : manualOnly ? "不自动续期" : "尚未刷新访问令牌"}</small>
      {deadline && <small>授权到期时间 {time(deadline)}</small>}
      <small>仅用于本地当前资产展示，未写入账本。</small>
    </div>
  </footer>;
}

function UnmatchedSourceNotice() {
  return <VibeNotice tone="warning" role="status" actions={
    <VibeLink variant="text" size="compact" href="/asset-sources">查看来源管理<VibeIcon name="arrow-right" /></VibeLink>
  }>
    未找到唯一匹配的手工「A 股」来源。持仓和资金只在这里显示，不计入总览。
  </VibeNotice>;
}

const syncFailure = "同步失败，请稍后重试。";
const confirmationFailures: Partial<Record<TzzbIssue, { summary: string; detail: string }>> = {
  connection: {
    summary: syncFailure,
    detail: "本次连接未完成，请检查网络后重试。",
  },
  network: { summary: syncFailure, detail: "无法连接同花顺，本次未获取持仓。请检查网络后重试。" },
  timeout: { summary: syncFailure, detail: "同花顺响应超时，本次未获取持仓。" },
  incomplete: { summary: syncFailure, detail: previewIssues.incomplete },
  older: { summary: syncFailure, detail: "同花顺返回的账本数据较早。请在手机投资账本重新同步并上传。" },
  reauthorize: {
    summary: "只读授权未通过，请重新授权。",
    detail: "授权已失效、权限不符或续期未获确认。请用原账户确认「仅限读取」。",
  },
  mismatch: { summary: "账户不符，请用原账户重新授权。", detail: previewIssues.mismatch },
  expired: { summary: "授权入口已过期，请重新授权。", detail: "请重新发起授权，在 5 分钟内完成确认。" },
};

function BrokerConfirmation({ checked, change }: { checked: boolean; change: (value: boolean) => void }) {
  return <label className="vibe-choice">
    <VibeCheckbox checked={checked} onCheckedChange={value => change(value === true)} />
    <span>电脑端只列出一个未标注券商的普通账户，我已核实它属于华林证券</span>
  </label>;
}

function TzzbSetup({ connection, matched, back, manualOnly }: {
  manualOnly: boolean;
  connection: Connection;
  matched: boolean;
  back: { href: string; label: string };
}) {
  const { state, start, clear, perform, pending, progress } = connection;
  const [confirmedUnnamed, setConfirmedUnnamed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const previousStep = useRef(confirming);
  const failure = confirming && state.phase === "error" ? confirmationFailures[state.issue] : null;
  const diagnostic = state.phase === "error" ? state.diagnostic : undefined;
  const detail = diagnostic ? tzzbDiagnosticText(diagnostic) : failure?.detail;
  const recheck = state.phase === "error" && (state.issue === "busy" || state.issue === "storage" ||
    (!confirming && state.issue === "connection"));
  useEffect(() => {
    if (previousStep.current !== confirming) title.current?.focus();
    previousStep.current = confirming;
  }, [confirming]);

  return (
    <section className="asset-source-flow tzzb-setup" aria-label="添加账户">
      <WorkbenchPageHeader title="添加账户" />
      <SourceFlowSteps step={confirming ? "preview" : "configure"} />
      <section className="asset-source-flow__panel" aria-labelledby="tzzb-setup-title">
        <div className="slim-row tzzb-setup-heading">
          <h2 ref={title} tabIndex={-1} id="tzzb-setup-title" aria-label={confirming ? "确认连接同花顺" : undefined}>
            <SourceSymbol source={{ kind: "plugin:tzzb" }} />连接同花顺
          </h2>
          <TzzbGuideButton />
        </div>
        {state.phase === "idle" && state.disconnected && !confirming &&
          <VibeNotice role="status" tone="success">已断开连接，手工账本保持不变。</VibeNotice>}
        {confirming ? <>
          <p>请在 5 分钟内完成授权。在同花顺官网核对应用名 <strong>{clientName}</strong>，确认「仅限读取」后点「同意并连接」。</p>
          <p>授权覆盖电脑端全部已同步账户。KanBan 会读取账户列表，只查询华林证券普通账户的持仓和可用资金。默认只查询明确标注华林的账户。</p>
          {!progress && <BrokerConfirmation checked={confirmedUnnamed} change={setConfirmedUnnamed} />}
          <p>授权在本机加密保存。{manualOnly ? "仅在连接和手动重新读取时查询，到期后需重新授权。" : "服务运行时，关闭网页也会定期读取并按需刷新访问令牌。授权到期后需本人重新确认。"}KanBan 不会下单或写入收益账本。</p>
          {matched ? <p>总资产、同步时间、账户和必要字段核对通过后，总览和资产页将用同花顺总资产替代手工 A 股金额，只计入一次，历史记录保留。</p>
            : <UnmatchedSourceNotice />}
        </> : <TzzbInstructions />}
        {state.phase === "error" && <VibeNotice
          role="alert"
          tone={state.issue === "cancelled" ? "info" : "error"}
          className={detail ? "tzzb-setup-failure" : undefined}
        >
          {failure?.summary ?? previewIssues[state.issue]}
          {detail && <VibeDisclosure key={detail} summary="详情">
            {detail}
            {diagnostic && failure && state.issue !== "connection" && <>。{failure.detail}</>}
          </VibeDisclosure>}
          {state.issue === "revokeLocal" && <CheckAuthorizedApps />}
        </VibeNotice>}
        {progress ? <AuthorizationProgress connection={connection} /> :
          <div className="asset-source-flow__actions">
            {confirming ? <VibeButton type="button" variant="text" disabled={!!pending}
              onClick={() => { setConfirmedUnnamed(false); setConfirming(false); clear(); }}>上一步</VibeButton> :
              <VibeLink href={back.href} variant="text">{back.label}</VibeLink>}
            {recheck ? <VibeButton type="button" disabled={!!pending} onClick={() => void perform("status")}>重新检查连接</VibeButton> :
              confirming ? <VibeButton type="button" variant="primary" disabled={!!pending}
                data-agent-confirm={manualOnly ? "在本机加密保存同花顺只读授权并读取一次" : "在本机加密保存同花顺只读授权并开启自动同步"}
                onClick={() => { start({ manualOnly, confirmedUnnamed }); setConfirmedUnnamed(false); }}>
                {manualOnly ? "授权并读取一次" : "授权并开启同步"}<VibeIcon name="arrow-up-right" />
              </VibeButton> : <VibeButton type="button" variant="primary"
                disabled={state.phase === "loading" || !!pending} aria-busy={state.phase === "loading"}
                onClick={() => setConfirming(true)}>下一步<VibeIcon name="arrow-right" /></VibeButton>}
          </div>}
      </section>
    </section>
  );
}

export function TzzbAccount({ scheme, targetId, manualOnly, showSetupWhileLoading }: {
  scheme: ProfitColorScheme;
  targetId?: string;
  manualOnly: boolean;
  showSetupWhileLoading: boolean;
}) {
  const matched = !!targetId;
  const connection = useTzzbConnection();
  const { state, pending, perform } = connection;
  const from = useSearchParams().get("from");
  const back = from === "new-source" ? { label: "返回选择来源", href: "/asset-sources/new?from=sources" } :
    from === "new" ? { label: "返回选择来源", href: "/asset-sources/new" } :
    from === "assets" ? { label: "返回资产", href: "/assets" } :
    from === "source-account" && targetId ? { label: "返回账户详情", href: accountHref(targetId, "/asset-sources") } :
    from === "sources" || from === "source-account" ? { label: "返回来源管理", href: "/asset-sources" } :
    { label: "返回插件市场", href: "/settings?view=plugins" };
  const [confirm, setConfirm] = useState(false);
  const [renew, setRenew] = useState(false);
  const [confirmedUnnamed, setConfirmedUnnamed] = useState(false);
  function closeRenew() {
    setRenew(false);
    setConfirmedUnnamed(false);
  }
  if (state.phase === "loading" && !showSetupWhileLoading) return <p className="slim-empty" role="status">正在检查本机连接…</p>;
  if (state.phase !== "connected") return <TzzbSetup manualOnly={manualOnly} connection={connection} matched={matched} back={back} />;

  const { status } = state;
  const working = !!pending || !!status.running || !!connection.progress;
  const syncBlocked = manualOnly ? status.issue === "revokeLocal" || status.issue === "storage"
    : !status.nextReadAt && !status.running && status.issue !== "connection";
  const needsAuthorization = status.issue === "reauthorize" || status.issue === "mismatch";
  const reauthorize = <VibeButton type="button" variant={needsAuthorization ? "primary" : "text"} disabled={working}
    onClick={() => setRenew(true)}>
    重新授权<VibeIcon name="arrow-up-right" />
  </VibeButton>;
  return (
    <>
      <WorkbenchPageHeader title="同花顺" backLink={back} actions={<>
        <VibeButton type="button" variant="text" disabled={working} onClick={() => setConfirm(true)}>断开连接</VibeButton>
        {needsAuthorization ? reauthorize : <VibeButton type="button" disabled={working || syncBlocked} onClick={() => void perform("sync")}>
          <VibeIcon name="refresh" />{pending === "sync" || status.running === "sync" ? "读取中…" : "重新读取"}
        </VibeButton>}
      </>} />
      <ConnectionFeedback status={status} connection={connection} />
      {!matched && <UnmatchedSourceNotice />}
      {status.snapshot && <Holdings snapshot={status.snapshot} scheme={scheme} connection={status} />}
      <ConnectionInfo manualOnly={manualOnly} status={status} reauthorize={needsAuthorization ? null : reauthorize} />
      {matched && status.snapshot?.syncedAt && <VibeLink href="/assets" variant="text">查看资产<VibeIcon name="arrow-right" /></VibeLink>}
      {renew && <VibeDialog title="重新授权原账户？" titleId="tzzb-reauthorize" onClose={closeRenew}
        description={manualOnly ? "仅手动读取，到期后需重新授权。核对通过后替换原授权。" :
          "将开启自动同步，关闭网页后服务仍会定期读取。核对通过后替换原授权。"}
        actions={<>
          <VibeButton type="button" variant="text" onClick={closeRenew}>取消</VibeButton>
          <VibeButton type="button" variant="primary" disabled={working}
            data-agent-confirm={manualOnly ? "重新授权并手动读取" : "重新授权并开启自动同步"}
            onClick={() => { connection.start({ manualOnly, confirmedUnnamed }); closeRenew(); }}>
            {manualOnly ? "重新授权并读取一次" : "重新授权并开启自动同步"}<VibeIcon name="arrow-up-right" />
          </VibeButton>
        </>}>
        <BrokerConfirmation checked={confirmedUnnamed} change={setConfirmedUnnamed} />
      </VibeDialog>}
      {confirm && <VibeDialog alert title="断开同花顺连接？" titleId="tzzb-disconnect"
        description="停止读取并申请撤销授权，删除本机凭证与当前持仓。恢复显示手工金额，已有账本不受影响。"
        onClose={() => setConfirm(false)} pending={pending === "disconnect"}
        actions={<>
          <VibeButton type="button" variant="text" disabled={pending === "disconnect"} onClick={() => setConfirm(false)}>取消</VibeButton>
          <VibeButton type="button" tone="danger" disabled={working} data-agent-confirm="撤销同花顺授权并删除本机连接"
            onClick={() => void perform("disconnect").finally(() => setConfirm(false))}>
            {pending === "disconnect" ? "正在断开…" : "确认断开"}
          </VibeButton>
        </>} />}
    </>
  );
}
