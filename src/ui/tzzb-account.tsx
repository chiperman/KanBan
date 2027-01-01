"use client";

import { useEffect, useRef, useState } from "react";
import { needsTzzbAuthorization, previewIssues, tzzbClientName, tzzbDiagnosticText, tzzbEntry, type TzzbSetupData, type TzzbStatus } from "@/shared/tzzb-preview";
import { useSearchParams } from "next/navigation";
import { portfolioReturn } from "./portfolio-navigation";
import { SourceLifecycleActions } from "./source-lifecycle-actions";
import { useAssetSourceCommand } from "./asset-source-command";
import { VibeStatusTag } from "./vibe/vibe-data-instrument";
import { VibeCheckbox } from "./vibe/vibe-choice-control";
import { VibeDialog } from "./vibe/vibe-dialog";
import { tzzbHref } from "./tzzb-overview";
import { useTzzbConnection } from "./tzzb-connection";
import { formatShanghaiDateTime } from "./shanghai-date-time";
import { VibeButton, VibeLink } from "./vibe/vibe-button";
import { useWorkbenchDisplayPreferences } from "./workbench-display-preferences";
import { AccountPortfolioForm } from "./account-portfolio-form";
import { VibeDisclosure } from "./vibe/vibe-disclosure";
import { VibeIcon } from "./vibe/vibe-icon";
import { VibeNotice } from "./vibe/vibe-notice";
import { WorkbenchPageHeader } from "./workbench-page-header";
import { SourceFlowSteps } from "./asset-source/flow-steps";
import { SourceSymbol } from "./source-symbol";
import { TzzbGuideButton, TzzbInstructions, tzzbManagement } from "./tzzb-guide";

const time = (ms: number) => formatShanghaiDateTime(new Date(ms), "second");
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
      progress.phase === "finishing" ? "正在验证连接并同步账户…" :
      progress.link ? "浏览器拦截了新窗口，请点击下方链接继续。" :
      `请在同花顺核对 ${tzzbClientName} 和「仅限读取」，再点「同意并连接」。`}</p>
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
  if (issue === "revokeLocal") return previewIssues[issue];
  if (diagnostic?.stage === "preparation" && diagnostic.category === "denied") {
    return "同花顺拒绝了看板的应用注册，尚未进入授权页。请检查看板版本，若已是最新版，请反馈此问题。";
  }
  if (diagnostic?.stage === "preparation" && diagnostic.category === "unavailable") {
    return "同花顺暂时无法注册应用，尚未进入授权页。请稍后重试。";
  }
  if (diagnostic?.stage !== "refresh") return previewIssues[issue];
  if (issue === "refreshExpiry") {
    return "无法确认自动续期的截止时间，本次授权已撤销。可以改用短期只读授权，需在同花顺重新确认。";
  }
  if (diagnostic.category === "unexpected") {
    return "本次未申请续期，但同花顺返回了续期凭据。已停止连接，请核对已授权应用。";
  }
  return previewIssues[issue];
}

function ToolCatalog({ disabled }: { disabled: boolean }) {
  const [result, setResult] = useState<string>();
  const [loading, setLoading] = useState(false);
  async function inspect() {
    setLoading(true);
    setResult(undefined);
    try {
      const response = await fetch("/api/asset-sources/tzzb", {
        method: "POST",
        headers: { "x-kanban-tzzb": "catalog" },
        cache: "no-store",
        redirect: "error",
      });
      if (!response.ok) throw new Error();
      const { tools } = await response.json();
      setResult(JSON.stringify(tools, null, 2));
    } catch {
      setResult("暂时无法读取工具目录。请检查本机登录和 TZZB 连接状态。");
    } finally {
      setLoading(false);
    }
  }
  return <VibeDisclosure summary="工具诊断">
    <VibeButton type="button" disabled={disabled || loading} onClick={() => void inspect()}>
      {loading ? "正在读取工具目录…" : "读取官方工具目录"}
    </VibeButton>
    {result !== undefined && <pre>{result}</pre>}
  </VibeDisclosure>;
}

function ConnectionFeedback({ status, connection }: { status: TzzbStatus; connection: Connection }) {
  const { authorization, progress } = connection;
  const { issue } = status;
  if (progress) return <section className="slim-section tzzb-details"><AuthorizationProgress connection={connection} /></section>;
  return <>
    {status.previousRevocationUnconfirmed &&
      <VibeNotice role="alert" tone="warning">未确认旧凭据是否失效。请核对同花顺的已授权应用，如有疑虑请撤回对应授权并重新连接。<CheckAuthorizedApps /></VibeNotice>}
    {issue && connection.pending !== "verify" && (authorization?.phase !== "error" || authorization.issue !== issue) &&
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

function GrantChoice({ allowed, renewable, onChange, disabled }: {
  allowed: boolean; renewable: boolean; onChange: (value: boolean) => void; disabled: boolean;
}) {
  return <>
    {allowed && <label className="slim-row">
      <VibeCheckbox checked={renewable} disabled={disabled} onCheckedChange={value => onChange(value === true)} />
      允许自动续期
    </label>}
    <p>{renewable
      ? "在本机加密保存续期凭据，仅在验证或同步时按需换取只读访问权限。同花顺说明授权有效期为 30 天，实际以返回的到期时间为准。"
      : "仅在本机加密保存短期只读授权，通常约 5 分钟后需重新授权。"}</p>
  </>;
}

type Props = TzzbSetupData & { from?: string };

function TzzbSetup({ connection, back, allowRenewal }: {
  allowRenewal: boolean;
  connection: Connection;
  back: React.ReactNode;
}) {
  const { state, start, clear, perform, pending, progress } = connection;
  const [optIn, setOptIn] = useState(false);
  const shortRetry = state.phase === "error" && state.issue === "refreshExpiry";
  const renewable = allowRenewal && !shortRetry && optIn;
  const [confirming, setConfirming] = useState(false);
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
        {confirming ? <>
          <p>请在 5 分钟内完成授权。在同花顺官网核对应用名 <strong>{tzzbClientName}</strong>，确认「仅限读取」后点「同意并连接」。</p>
          <p>同花顺的只读授权覆盖电脑端全部已同步数据。KanBan 将同步各账户余额、持仓、来源日期及股票账户的历史走势和交易流水，加密保存在本机。历史和流水仅在股票账户详情展示。查看单日贡献时会按需查询当天明细。你可以逐户选择投资分类和是否计入本机总资产。</p>
          <GrantChoice allowed={allowRenewal && !shortRetry} renewable={renewable} onChange={setOptIn} disabled={!!pending || !!progress} />
        </> : <TzzbInstructions />}
        {state.phase === "error" && <VibeNotice
          role="alert"
          tone={state.issue === "cancelled" ? "info" : "error"}
          className={diagnostic ? "tzzb-setup-failure" : undefined}
        >
          {state.deleted && "本机连接凭证及全部账户快照已删除。"}{authorizationMessage(state)}
          {diagnostic && <VibeDisclosure summary="详情">{tzzbDiagnosticText(diagnostic)}</VibeDisclosure>}
          {state.issue === "revokeLocal" && <CheckAuthorizedApps />}
        </VibeNotice>}
        {progress ? <AuthorizationProgress connection={connection} /> :
          <div className="asset-source-flow__actions">
            {confirming ? <VibeButton type="button" variant="text" disabled={!!pending}
              onClick={() => { setConfirming(false); setOptIn(false); clear(); }}>上一步</VibeButton> : back}
            {recheck ? <VibeButton type="button" disabled={!!pending} onClick={() => void perform("status")}>重新检查连接</VibeButton> :
              confirming ? <VibeButton type="button" variant="primary" disabled={!!pending}
                data-agent-confirm={renewable ? "保存可续期只读授权并同步账户资产" : "保存短期只读授权并同步账户资产"}
                onClick={() => { if (shortRetry) setOptIn(false); start(renewable); }}>
                {shortRetry ? "改用短期授权" : "授权并连接"}<VibeIcon name="arrow-up-right" />
              </VibeButton> : <VibeButton type="button" variant="primary" disabled={!!pending}
                onClick={() => setConfirming(true)}>下一步<VibeIcon name="arrow-right" /></VibeButton>}
          </div>}
      </section>
    </section>
  );
}

export function TzzbConnection({ status: initial, allowRenewal, from }: Props) {
  const connection = useTzzbConnection(initial);
  const { showSensitiveInfo } = useWorkbenchDisplayPreferences();
  const { state, pending, perform } = connection;
  const [renew, setRenew] = useState<string>();
  const [optIn, setOptIn] = useState(false);
  const renewable = allowRenewal && optIn;
  const params = useSearchParams();
  const operation = useAssetSourceCommand({
    revision: state.phase === "connected" ? state.status.revision ?? "" : "",
    reload: () => void perform("status"),
    deleted: connection.deleted,
  });
  const backLink = from === "new" || from === "new-source"
    ? { href: from === "new-source" ? "/asset-sources/new?from=sources" : "/asset-sources/new", label: "返回选择来源" }
    : from === "sources" ? { href: "/asset-sources", label: "返回来源管理" }
    : from === "assets" ? { href: portfolioReturn(params.get("returnTo"), tzzbHref), label: "返回账户详情" }
    : { href: "/settings?view=plugins", label: "返回插件市场" };
  if (state.phase !== "connected") return <TzzbSetup connection={connection} allowRenewal={allowRenewal}
    back={<VibeLink href={backLink.href} variant="text">{backLink.label}</VibeLink>} />;

  const { status } = state;
  const deadline = status.refreshUntil ?? status.accessUntil;
  const accountKey = params.get("account");
  const single = status.assets?.accounts.find(account => account.key === accountKey);
  const working = !!pending || !!status.running || !!connection.progress || operation.blocked;
  const needsAuthorization = needsTzzbAuthorization(status.issue);
  const shortRetry = connection.authorization?.phase === "error"
    ? connection.authorization.issue === "refreshExpiry" : status.issue === "refreshExpiry";
  const verifying = pending === "verify" || status.running === "verify";
  const heading = verifying ? "正在验证连接…" : state.verified ? "连接验证通过" : tzzbEntry(status).label;
  const scope = status.cleanupPending ? "整份授权（已移除本机快照）" : "整份授权下的全部账户" + (status.snapshotInvalid ? "（本机数量未知）" : "（本机 " + status.accountCount + " 个）");
  return (
    <>
      <section className="asset-source-detail__header">
        <WorkbenchPageHeader title="同花顺 TZZB · 账户设置" backLink={backLink} actions={<TzzbGuideButton />} />
      </section>
      <div className="asset-source-detail__settings">
        <section className="asset-source-detail__setting-section">
          <h2>基本信息</h2>
          <div className="asset-source-detail__setting-content">
            <dl>
              <div><dt>来源类型</dt><dd>同花顺投资账本 · MCP</dd></div>
              <div><dt>管理范围</dt><dd>{scope}</dd></div>
            </dl>
            {status.assets?.accounts.map((account, index) => (!single || single === account) && <section className="slim-section" key={account.key}>
              <h3>{showSensitiveInfo && account.name || account.kind + " " + (index + 1)}</h3>
              <AccountPortfolioForm source={{ id: "tzzb", kind: "plugin:tzzb", portfolio: account.portfolio }}
                local={{ key: account.key, revision: status.revision ?? "", reload: () => void perform("status") }}
                busy={working || !status.revision} />
            </section>)}
            {!status.cleanupPending && <>
              <p>断开、恢复、重新授权和删除均对全部账户生效。已归类的账户在本机收益页按账本汇总。</p>
              <div className="asset-source-detail__metadata-actions">
                <VibeLink href={tzzbHref} variant="outline" prefetch={false}>查看持仓</VibeLink>
              </div>
            </>}
          </div>
        </section>
        <section className="asset-source-detail__setting-section">
          <h2>连接与授权</h2>
          <div className="asset-source-detail__setting-content">
            <VibeStatusTag tone={status.paused ? "muted" : status.issue || status.snapshotInvalid || status.cleanupPending ? "warning" : status.lastVerifiedAt ? "success" : "muted"}>{heading}</VibeStatusTag>
            {status.cleanupPending ? <VibeNotice role="alert" tone="warning">
              已移除全部本机快照，凭证清理与授权撤销尚未确认。请检查本机存储后再次确认永久删除，并核对同花顺授权。
              <CheckAuthorizedApps />
            </VibeNotice> : <>
              {status.snapshotInvalid && <VibeNotice role="alert" tone="warning">本机快照无法读取，已暂停同步。请先检查备份。重新授权将替换全部快照，请重新确认各账户的计入选择。</VibeNotice>}
              <ConnectionFeedback status={status} connection={connection} />
              <ToolCatalog disabled={working || !!status.paused} />
              <dl>
                <div><dt>只读权限</dt><dd>账户、持仓、盈亏与交易流水读取</dd></div>
                <div><dt>授权方式</dt><dd>{status.refreshUntil ? "可续期只读" : "短期只读"}</dd></div>
                {status.lastVerifiedAt && <div><dt>上次验证通过</dt><dd>{time(status.lastVerifiedAt)}</dd></div>}
                {status.renewedAt && <div><dt>访问令牌刷新</dt><dd>{time(status.renewedAt)}</dd></div>}
                {deadline && <div><dt>授权到期时间</dt><dd>{time(deadline)}</dd></div>}
              </dl>
              {!connection.progress && <div className="asset-source-detail__metadata-actions">
                <VibeButton type="button" variant="outline" disabled={working || status.issue === "revokeLocal" || status.issue === "storage"}
                  onClick={() => { setOptIn(false); setRenew(status.revision); }}>
                  {shortRetry ? "改用短期授权" : "重新授权"}<VibeIcon name="arrow-up-right" /></VibeButton>
                {!status.paused && !status.snapshotInvalid && !needsAuthorization && status.issue !== "revokeLocal" && status.issue !== "storage" &&
                  <VibeButton type="button" variant="outline" aria-busy={verifying} disabled={working} onClick={() => void perform("verify")}>
                    {verifying ? "验证中…" : "验证连接"}
                  </VibeButton>}
              </div>}
            </>}
          </div>
        </section>
        <SourceLifecycleActions key={status.revision} sourceId="tzzb" name="同花顺 TZZB" operation={operation}
          disabled={!!pending || !!status.running || !!connection.progress || !status.revision}
          hideConnectionAction={status.cleanupPending} disconnected={!!status.paused} restoreDisabled={needsAuthorization}
          disconnectImpact={"暂停" + scope + "的同步。保留授权、余额、持仓和历史快照，授权到期后需重新授权。"}
          deleteImpact={status.cleanupPending ? "继续移除整份授权的本机凭证并申请撤销。已移除的快照不会恢复。" : "永久删除" + scope + "的本机余额、持仓、历史走势、交易流水、分类记录和连接凭证，并申请撤销授权。同花顺平台数据保留。"} />
      </div>
      {renew && renew === status.revision && <VibeDialog title="重新授权 TZZB MCP？" titleId="tzzb-reauthorize" onClose={() => setRenew(undefined)}
        description={`请在同花顺官网核对 ${tzzbClientName} 和「仅限读取」。验证后将替换原授权和本机资产快照，清除同花顺的本机分类和日余额记录，重新同步后需逐户重新选择分类和是否计入总资产。`}
        actions={<>
          <VibeButton type="button" variant="text" onClick={() => setRenew(undefined)}>取消</VibeButton>
          <VibeButton type="button" variant="primary" disabled={working}
            data-agent-confirm={renewable ? "以可续期只读授权替换原授权" : "以短期只读授权替换原授权"}
            onClick={() => { connection.start(renewable); setRenew(undefined); }}>
            前往授权<VibeIcon name="arrow-up-right" />
          </VibeButton>
        </>}>
        <GrantChoice allowed={allowRenewal} renewable={renewable} onChange={setOptIn} disabled={working} />
      </VibeDialog>}
    </>
  );
}
