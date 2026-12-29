import type { TzzbEntry } from "@/shared/tzzb-preview";
import { SourceSymbol } from "@/ui/source-symbol";
import { TzzbGuideButton } from "@/ui/tzzb-guide";
import { VibeDisclosure } from "@/ui/vibe/vibe-disclosure";
import type { AvailablePluginStatus, PluginManagementStatus } from "@/domain/plugin-management";
import { comparePluginVersions } from "@/domain/plugin-version";
import { VibeButton, VibeLink } from "@/ui/vibe/vibe-button";
import { VibeStatusTag } from "@/ui/vibe/vibe-data-instrument";

import { pluginCapabilityLabel, pluginChannelLabel, pluginReviewLabel } from "./labels";
import type { Confirmation } from "./requests";

export function PluginCard({
  p,
  tzzbEntry,
  installed,
  published,
  demoMode,
  blocked,
  setConfirmation,
  perform,
}: {
  p: AvailablePluginStatus;
  tzzbEntry?: TzzbEntry;
  installed: PluginManagementStatus["installed"][number] | undefined;
  published: AvailablePluginStatus | undefined;
  demoMode: boolean;
  blocked: boolean;
  setConfirmation(confirmation: Confirmation): void;
  perform(confirmation: Confirmation): Promise<void>;
}) {
  const category = pluginChannelLabel(p.channel);
  const review = pluginReviewLabel(p.review);
  const bundled = p.channel === "bundled";
  const tzzb = bundled && p.id === "plugin:tzzb";
  const version = installed?.version ?? p.version;
  const versionLabel = version && version !== "未构建" ? `v${version}` : version;
  const update =
    installed &&
    published?.channel === "community" &&
    published?.version &&
    comparePluginVersions(published.version, installed.version) > 0;
  return (
    <article className="plugin-marketplace__card" key={p.id} aria-labelledby={`plugin-${p.id}`}>
      <header className="plugin-marketplace__card-header">
        <div className="plugin-marketplace__card-heading">
          <h3 id={`plugin-${p.id}`} className={tzzb ? "portfolio-source-name" : undefined}>
            {tzzb && <SourceSymbol source={{ kind: "plugin:tzzb" }} />}{p.label}
          </h3>
          <div className="plugin-marketplace__card-context">
            <span>{category}</span>
            {versionLabel ? <span>{versionLabel}</span> : null}
          </div>
        </div>
        <VibeStatusTag className="plugin-marketplace__card-status" tone={installed && !installed.healthy ? "error" : "muted"}>
          {installed ? (!installed.healthy ? "文件损坏" : installed.enabled ? "已启用" : "已停用") : "未安装"}
        </VibeStatusTag>
      </header>
      <div className="plugin-marketplace__card-content">
        <p className="plugin-marketplace__card-summary">{p.summary}</p>
        {!bundled ? (
          <dl className="plugin-marketplace__meta">
            <div>
              <dt>发布者</dt>
              <dd>{p.publisher}</dd>
            </div>
            <div>
              <dt>目录状态</dt>
              <dd>{review}</dd>
            </div>
            {p.license ? (
              <div>
                <dt>许可证</dt>
                <dd>{p.license}</dd>
              </div>
            ) : null}
          </dl>
        ) : null}
        {p.capabilities?.length ? (
          <div className="plugin-marketplace__capabilities">
            <span>插件能力</span>
            <ul>
              {p.capabilities.map((capability) => (
                <li key={capability}>{pluginCapabilityLabel(capability)}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
      <div className="plugin-marketplace__card-actions">
        <div className="plugin-marketplace__actions">
        {tzzb && !demoMode && tzzbEntry && installed?.healthy && installed.enabled && <>
          <VibeLink href="/asset-sources/tzzb" prefetch={false} variant="text">
            {tzzbEntry === "manage" ? "管理连接" : "添加账户"}
          </VibeLink>
          <TzzbGuideButton />
        </>}
        {bundled ? (
          installed?.healthy && installed.enabled && installed.assetSource ? (
            demoMode ? <VibeButton disabled variant="text">添加账户</VibeButton> : <VibeLink href="/asset-sources/new" variant="text">添加账户</VibeLink>
          ) : null
        ) : !installed ? (
          <VibeButton
            disabled={demoMode || blocked || !p.version}
            onClick={() =>
              setConfirmation({
                action: "install",
                id: p.id,
                label: p.label,
                version: p.version ?? undefined,
                publisher: p.publisher,
                repository: p.repository,
                release: p.release,
                sha256: p.sha256,
                channel: p.channel,
                review: p.review,
                license: p.license,
                capabilities: p.capabilities,
              })
            }
          >
            {p.version ? "安装" : "待发布"}
          </VibeButton>
        ) : (
          <>
            {update ? (
              <VibeButton
                disabled={demoMode || blocked}
                wrap
                onClick={() =>
                  setConfirmation({
                    action: "update",
                    id: p.id,
                    label: p.label,
                    version: published.version ?? undefined,
                    publisher: published.publisher,
                    repository: published.repository,
                    release: published.release,
                    sha256: published.sha256,
                    channel: published.channel,
                    review: published.review,
                    license: published.license,
                    capabilities: published.capabilities,
                  })
                }
              >
                更新至 {published.version}
              </VibeButton>
            ) : null}
            <VibeButton
              disabled={demoMode || blocked}
              onClick={() =>
                void perform({
                  action: installed.enabled ? "disable" : "enable",
                  id: p.id,
                  label: p.label,
                })
              }
            >
              {installed.enabled ? "停用" : "启用"}
            </VibeButton>
            <VibeButton
              disabled={demoMode || blocked}
              variant="text"
              onClick={() => setConfirmation({ action: "uninstall", id: p.id, label: p.label })}
            >
              卸载
            </VibeButton>
            {installed.healthy && installed.enabled && installed.assetSource ? (
              demoMode ? (
                <VibeButton disabled variant="text">
                  添加账户
                </VibeButton>
              ) : (
                <VibeLink href="/asset-sources/new" variant="text">
                  添加账户
                </VibeLink>
              )
            ) : null}
          </>
        )}
        </div>
        {p.homepage ? (
          <VibeLink href={p.homepage} target="_blank" rel="noreferrer" variant="text">
            项目主页
          </VibeLink>
        ) : null}
      </div>
      {installed?.retainedVersions.length ? (
        <VibeDisclosure className="plugin-marketplace__history" summary="查看历史版本">
          <div className="plugin-marketplace__versions">
            {installed.retainedVersions.map((v) => (
              <VibeButton
                key={v}
                disabled={demoMode || blocked}
                size="compact"
                variant="text"
                wrap
                onClick={() =>
                  setConfirmation({ action: "rollback", id: p.id, label: p.label, version: v })
                }
              >
                回滚至 {v}
              </VibeButton>
            ))}
          </div>
        </VibeDisclosure>
      ) : null}
    </article>
  );
}
