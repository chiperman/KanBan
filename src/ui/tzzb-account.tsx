"use client";

import { useEffect, useRef, useState } from "react";
import { needsTzzbAuthorization, previewIssues, tzzbClientName, tzzbDiagnosticText, tzzbEntry, type TzzbSetupData, type TzzbStatus } from "@/shared/tzzb-preview";
import { VibeCheckbox } from "./vibe/vibe-choice-control";
import { VibeDialog } from "./vibe/vibe-dialog";
import { useTzzbConnection } from "./tzzb-connection";
import { formatShanghaiDateTime } from "./shanghai-date-time";
import { VibeButton, VibeLink } from "./vibe/vibe-button";
import { VibeDisclosure } from "./vibe/vibe-disclosure";
import { VibeIcon } from "./vibe/vibe-icon";
import { VibeNotice } from "./vibe/vibe-notice";
import { WorkbenchPageHeader } from "./workbench-page-header";
import { SourceFlowSteps } from "./asset-source/flow-steps";
import { SourceSymbol } from "./source-symbol";
import { TzzbGuideButton, TzzbInstructions, tzzbManagement } from "./tzzb-guide";

const clientName = tzzbClientName(process.env.NODE_ENV === "production");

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
      progress.phase === "finishing" ? "正在验证 MCP 连接并保存授权…" :
      progress.link ? "浏览器拦截了新窗口，请点击下方链接继续。" :
      `请在同花顺核对 ${clientName} 和「仅限读取」，再点「同意并连接」。`}</p>
    <div className="slim-actions">
      <VibeButton type="button" variant="text" disabled={progress.phase === "finishing"} onClick={cancelAuthorization}>取消授权</VibeButton>
      {progress.phase === "waiting" && progress.link &&
        <VibeLink href={progress.link} target="_blank" rel="noopener noreferrer" variant="primary">
          打开同花顺授权页<VibeIcon name="arrow-up-right" />
        </VibeLink>}
    </div>
  </>;
}

function authorizationMessage(error: Extract<Connection["state"], { phase: "error" }>) {
  const { issue, diagnostic } = error;
  if (issue === "revokeLocal" || diagnostic?.stage !== "refresh") return previewIssues[issue];
  if (diagnostic.category === "scopeMissing") {
    return "同花顺未返回续期权限范围，未保存本次授权。可关闭「允许续期」后重新授权。";
  }
  if (diagnostic.category === "unexpected") {
    return "本次未申请续期，但同花顺返回了续期凭据。已停止连接，请核对已授权应用。";
  }
  return previewIssues[issue];
}

function ConnectionFeedback({ status, connection }: { status: TzzbStatus; connection: Connection }) {
  const { authorization, progress } = connection;
  const { issue } = status;
  if (progress) return <section className="slim-section tzzb-details"><AuthorizationProgress connection={connection} /></section>;
  return <>
    {status.previousRevocationUnconfirmed &&
      <VibeNotice role="alert" tone="warning">此前授权的撤销结果未确认。请核对多余授权，保留当前连接。<CheckAuthorizedApps /></VibeNotice>}
    {issue && authorization?.phase !== "error" &&
      <VibeNotice role="alert" tone="warning">{previewIssues[issue]}
      {issue === "revokeLocal" && <CheckAuthorizedApps />}
    </VibeNotice>}
    {authorization?.phase === "error" &&
      <VibeNotice role="alert" tone={authorization.issue === "cancelled" ? "info" : "warning"}
        className={authorization.diagnostic ? "tzzb-setup-failure" : undefined}>
        {authorization.issue === "cancelled" ? "已取消重新授权，原连接未更改。" : authorizationMessage(authorization)}
        {authorization.diagnostic && <VibeDisclosure summary="详情">
          {tzzbDiagnosticText(authorization.diagnostic)}
        </VibeDisclosure>}
        {authorization.issue === "revokeLocal" && <CheckAuthorizedApps />}
      </VibeNotice>}
    {authorization?.phase === "updated" && !issue && !status.previousRevocationUnconfirmed &&
      <VibeNotice role="status" tone="success">已重新授权并验证连接。</VibeNotice>}
  </>;
}

function grantNotice(renewable: boolean) {
  return "授权在本机加密保存。" + (renewable
    ? "仅在验证连接时按需刷新访问令牌，授权到期后需重新确认。"
    : "不申请续期，访问令牌到期后需重新授权。");
}

function RenewalChoice({ checked, onChange }: { checked: boolean; onChange(value: boolean): void }) {
  return <label className="slim-actions">
    <VibeCheckbox checked={checked} onCheckedChange={value => onChange(value === true)} />
    允许续期
  </label>;
}

type Props = TzzbSetupData & { from?: string };

function TzzbSetup({ connection, back, manualOnly }: {
  manualOnly: boolean;
  connection: Connection;
  back: React.ReactNode;
}) {
  const { state, start, clear, perform, pending, progress } = connection;
  const [confirming, setConfirming] = useState(false);
  const [allowRenewal, setAllowRenewal] = useState(false);
  const renewable = !manualOnly && allowRenewal;
  const title = useRef<HTMLHeadingElement>(null);
  const diagnostic = state.phase === "error" ? state.diagnostic : undefined;
  const recheck = state.phase === "error" && (state.issue === "busy" || state.issue === "storage" ||
    (!confirming && state.issue === "connection"));
  useEffect(() => {
    title.current?.focus({ preventScroll: true });
  }, [confirming]);

  return (
    <section className="asset-source-flow tzzb-setup" aria-label="添加账户">
      <WorkbenchPageHeader title="添加账户" />
      <SourceFlowSteps step={confirming ? "preview" : "configure"} />
      <section className="asset-source-flow__panel" aria-labelledby="tzzb-setup-title">
        <div className="slim-row tzzb-setup-heading">
          <h2 ref={title} tabIndex={-1} id="tzzb-setup-title" aria-label={confirming ? "确认连接同花顺 TZZB MCP" : undefined}>
            <SourceSymbol source={{ kind: "plugin:tzzb" }} />同花顺 TZZB MCP
          </h2>
          <TzzbGuideButton />
        </div>
        {state.phase === "idle" && state.disconnected && !confirming &&
          <VibeNotice role="status" tone="success">已断开连接。</VibeNotice>}
        {confirming ? <>
          <p>请在 5 分钟内完成授权。在同花顺官网核对应用名 <strong>{clientName}</strong>，确认「仅限读取」后点「同意并连接」。</p>
          <p>同花顺的只读授权覆盖电脑端全部已同步数据。KanBan 仅验证 MCP 连接，不读取资产。</p>
          <p>{grantNotice(renewable)}</p>
          {!manualOnly && !progress && <RenewalChoice checked={renewable} onChange={setAllowRenewal} />}
        </> : <TzzbInstructions />}
        {state.phase === "error" && <VibeNotice
          role="alert"
          tone={state.issue === "cancelled" ? "info" : "error"}
          className={diagnostic ? "tzzb-setup-failure" : undefined}
        >
          {authorizationMessage(state)}
          {diagnostic && <VibeDisclosure summary="详情">{tzzbDiagnosticText(diagnostic)}</VibeDisclosure>}
          {state.issue === "revokeLocal" && <CheckAuthorizedApps />}
        </VibeNotice>}
        {progress ? <AuthorizationProgress connection={connection} /> :
          <div className="asset-source-flow__actions">
            {confirming ? <VibeButton type="button" variant="text" disabled={!!pending}
              onClick={() => { setConfirming(false); setAllowRenewal(false); clear(); }}>上一步</VibeButton> : back}
            {recheck ? <VibeButton type="button" disabled={!!pending} onClick={() => void perform("status")}>重新检查连接</VibeButton> :
              confirming ? <VibeButton type="button" variant="primary" disabled={!!pending}
                data-agent-confirm={renewable ? "验证连接并在本机加密保存可续期只读授权" : "验证连接并在本机加密保存不可续期只读授权"}
                onClick={() => start({ manualOnly: !renewable })}>
                授权并连接<VibeIcon name="arrow-up-right" />
              </VibeButton> : <VibeButton type="button" variant="primary" disabled={!!pending}
                onClick={() => setConfirming(true)}>下一步<VibeIcon name="arrow-right" /></VibeButton>}
          </div>}
      </section>
    </section>
  );
}

export function TzzbConnection({ status: initial, manualOnly, from }: Props) {
  const connection = useTzzbConnection(initial);
  const { state, pending, perform } = connection;
  const [confirm, setConfirm] = useState(false);
  const [renew, setRenew] = useState(false);
  const [allowRenewal, setAllowRenewal] = useState(false);
  const renewable = !manualOnly && allowRenewal;
  const back = from === "new" || from === "new-source"
    ? <VibeLink href={from === "new-source" ? "/asset-sources/new?from=sources" : "/asset-sources/new"} variant="text">返回选择来源</VibeLink>
    : <VibeLink href="/settings?view=plugins" variant="text">返回插件市场</VibeLink>;
  if (state.phase !== "connected") return <TzzbSetup manualOnly={manualOnly} connection={connection} back={back} />;

  const { status } = state;
  const deadline = status.refreshUntil ?? status.accessUntil;
  const working = !!pending || !!status.running || !!connection.progress;
  const needsAuthorization = needsTzzbAuthorization(status.issue);
  return (
    <section className="asset-source-flow tzzb-setup" aria-label="管理连接">
      <WorkbenchPageHeader title="同花顺 TZZB MCP" actions={<TzzbGuideButton />} />
      <section className="asset-source-flow__panel">
        <h2 role="status">{tzzbEntry(status).label}</h2>
        <ConnectionFeedback status={status} connection={connection} />
        <p>仅验证 MCP 连接，不读取资产。{!needsAuthorization && grantNotice(status.refreshUntil !== null)}</p>
        {status.lastVerifiedAt && <p>上次验证通过 {time(status.lastVerifiedAt)}</p>}
        {status.renewedAt && <p>访问令牌刷新于 {time(status.renewedAt)}</p>}
        {deadline && <p>授权到期时间 {time(deadline)}</p>}
        {!connection.progress && <div className="asset-source-flow__actions">
          {back}
          <div className="slim-actions">
            <VibeButton type="button" variant="text" disabled={working} onClick={() => setConfirm(true)}>断开连接</VibeButton>
            <VibeButton type="button" variant={needsAuthorization ? "primary" : "text"} disabled={working}
              onClick={() => { setAllowRenewal(false); setRenew(true); }}>重新授权<VibeIcon name="arrow-up-right" /></VibeButton>
            {!needsAuthorization && status.issue !== "revokeLocal" && status.issue !== "storage" &&
              <VibeButton type="button" variant="primary" disabled={working} onClick={() => void perform("verify")}>
                {pending === "verify" || status.running === "verify" ? "验证中…" : "验证连接"}
              </VibeButton>}
          </div>
        </div>}
      </section>
      {renew && <VibeDialog title="重新授权 TZZB MCP？" titleId="tzzb-reauthorize" onClose={() => setRenew(false)}
        description={`请在同花顺官网核对 ${clientName} 和「仅限读取」。连接验证通过后将替换原授权。${grantNotice(renewable)}`}
        actions={<>
          <VibeButton type="button" variant="text" onClick={() => setRenew(false)}>取消</VibeButton>
          <VibeButton type="button" variant="primary" disabled={working}
            data-agent-confirm={renewable ? "以可续期只读授权替换原授权" : "以不可续期只读授权替换原授权"}
            onClick={() => { connection.start({ manualOnly: !renewable }); setRenew(false); }}>
            前往授权<VibeIcon name="arrow-up-right" />
          </VibeButton>
        </>}>
        {!manualOnly && <RenewalChoice checked={renewable} onChange={setAllowRenewal} />}
      </VibeDialog>}
      {confirm && <VibeDialog alert title="断开同花顺连接？" titleId="tzzb-disconnect"
        description="将申请撤销授权并删除本机凭证。"
        onClose={() => setConfirm(false)} pending={pending === "disconnect"}
        actions={<>
          <VibeButton type="button" variant="text" disabled={pending === "disconnect"} onClick={() => setConfirm(false)}>取消</VibeButton>
          <VibeButton type="button" tone="danger" disabled={working} data-agent-confirm="撤销同花顺授权并删除本机连接"
            onClick={() => void perform("disconnect").finally(() => setConfirm(false))}>
            {pending === "disconnect" ? "正在断开…" : "确认断开"}
          </VibeButton>
        </>} />}
    </section>
  );
}
