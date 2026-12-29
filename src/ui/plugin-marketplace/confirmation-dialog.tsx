import { VibeButton, VibeLink } from "@/ui/vibe/vibe-button";
import { VibeDialog } from "@/ui/vibe/vibe-dialog";
import type { ReactNode } from "react";

import { pluginCapabilityDetail, pluginChannelLabel, pluginReviewLabel } from "./labels";
import type { Confirmation } from "./requests";

function actionLabel(action: Confirmation["action"]): string {
  if (action === "install" || action === "import") return "安装插件";
  if (action === "update") return "更新插件";
  if (action === "uninstall") return "卸载插件";
  if (action === "rollback") return "回滚插件";
  if (action === "enable") return "启用插件";
  return "停用插件";
}

function DetailList({ children }: { children: ReactNode }) {
  return <dl className="plugin-marketplace__detail-list">{children}</dl>;
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function PluginConfirmationDialog({
  confirmation,
  pending,
  blocked,
  feedback,
  setConfirmation,
  perform,
}: {
  confirmation: Confirmation;
  pending: boolean;
  blocked: boolean;
  feedback: ReactNode;
  setConfirmation(confirmation: Confirmation | null): void;
  perform(confirmation: Confirmation): Promise<void>;
}) {
  return (
    <VibeDialog
      alert={confirmation.action === "uninstall"}
      titleId="plugin-confirm-title"
      title={
        confirmation.action === "import"
          ? `安装 ${confirmation.info.label}`
          : `${actionLabel(confirmation.action)} ${confirmation.label}`
      }
      onClose={() => {
        if (!pending) setConfirmation(null);
      }}
      pending={pending}
      className="plugin-marketplace__dialog"
      finalFocus={confirmation.action === "import"
        ? "#plugin-marketplace-local-import"
        : confirmation.action === "uninstall"
          ? () => document.getElementById(`plugin-uninstall-${confirmation.id}`)
            ?? document.querySelector<HTMLElement>(".plugin-marketplace__grid[data-detail-open] .plugin-marketplace__back")
            ?? document.getElementById("plugin-marketplace-search")
          : undefined}
      description={
        confirmation.action === "uninstall"
          ? "移除插件后会停止此接入的读取，账户、凭证与历史仍然保留。"
          : confirmation.action === "rollback"
            ? `将使用已保留的 ${confirmation.version} 版本。账户与历史保留。`
            : confirmation.action === "import"
              ? "这是未审核的本地插件包。插件会在运行 KanBan 的电脑上执行。请先核对开发者和插件来源。"
              : confirmation.channel === "community"
              ? "社区收录只表示目录登记，KanBan 未审核插件代码。插件会在运行 KanBan 的电脑上执行。请先核对来源和声明能力。"
              : "这是未审核的第三方代码，会在运行 KanBan 的电脑上执行。请先核对发布者、仓库和声明能力。"
      }
      actions={
        <>
          <VibeButton disabled={pending} variant="text" onClick={() => setConfirmation(null)}>
            取消
          </VibeButton>
          <VibeButton
            disabled={pending || blocked}
            data-agent-confirm={`${actionLabel(confirmation.action)} ${confirmation.action === "import" ? confirmation.info.label : confirmation.label}`}
            onClick={() => void perform(confirmation)}
          >
            {pending ? "正在处理…" : actionLabel(confirmation.action)}
          </VibeButton>
        </>
      }
    >
      {feedback}
      {confirmation.action === "import" ? (
        <div className="plugin-marketplace__install plugin-marketplace__install-details">
          <div className="plugin-marketplace__install-heading">
            <h3>安装信息</h3>
            <span>v{confirmation.info.version}</span>
          </div>
          <DetailList>
            <Detail label="来源">本地导入</Detail>
            <Detail label="目录状态">未审核</Detail>
            <Detail label="发布者">{confirmation.info.publisher}</Detail>
            <Detail label="插件 ID"><code>{confirmation.info.id}</code></Detail>
            {confirmation.info.license ? <Detail label="许可证">{confirmation.info.license}</Detail> : null}
            <Detail label="声明能力">
              {confirmation.info.capabilities.map(pluginCapabilityDetail).join("、")}
            </Detail>
            <Detail label="文件校验">
              <code className="plugin-marketplace__checksum">SHA-256 {confirmation.info.sha256}</code>
            </Detail>
          </DetailList>
          <p className="plugin-marketplace__install-summary">{confirmation.info.summary}</p>
        </div>
      ) : null}
      {confirmation.action !== "import" && ["install", "update"].includes(confirmation.action) ? (
        <div className="plugin-marketplace__install plugin-marketplace__install-details">
          <div className="plugin-marketplace__install-heading">
            <h3>安装信息</h3>
            <span>v{confirmation.version}</span>
          </div>
          <DetailList>
            {confirmation.channel ? <Detail label="来源">{pluginChannelLabel(confirmation.channel)}</Detail> : null}
            {confirmation.review ? <Detail label="目录状态">{pluginReviewLabel(confirmation.review)}</Detail> : null}
            {confirmation.publisher ? <Detail label="发布者">{confirmation.publisher}</Detail> : null}
            {confirmation.repository ? (
              <Detail label={confirmation.release ? "发布版本" : "项目仓库"}>
                <VibeLink
                  href={confirmation.release
                    ? `https://github.com/${confirmation.repository}/releases/tag/${encodeURIComponent(confirmation.release)}`
                    : `https://github.com/${confirmation.repository}`}
                  target="_blank"
                  rel="noreferrer"
                  variant="text"
                  wrap
                >
                  {confirmation.repository}
                  {confirmation.release ? ` / ${confirmation.release}` : null}
                </VibeLink>
              </Detail>
            ) : null}
            {confirmation.license ? <Detail label="许可证">{confirmation.license}</Detail> : null}
            {confirmation.capabilities?.length ? (
              <Detail label="声明能力">
                {confirmation.capabilities.map(pluginCapabilityDetail).join("、")}
              </Detail>
            ) : null}
            {confirmation.sha256 ? (
              <Detail label="文件校验">
                <code className="plugin-marketplace__checksum">SHA-256 {confirmation.sha256}</code>
              </Detail>
            ) : null}
          </DetailList>
        </div>
      ) : null}
    </VibeDialog>
  );
}
