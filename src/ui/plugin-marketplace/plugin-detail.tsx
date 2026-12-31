import type { TzzbEntry } from "@/shared/tzzb-preview";
import { TzzbGuideButton } from "@/ui/tzzb-guide";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import { isPersistedAssetSourceKind } from "@/domain/asset-source-kinds";
import type { AvailablePluginStatus } from "@/domain/plugin-management";
import { SourceSymbol } from "@/ui/source-symbol";
import { VibeButton, VibeLink } from "@/ui/vibe/vibe-button";
import { VibeStatusTag } from "@/ui/vibe/vibe-data-instrument";
import { VibeIcon } from "@/ui/vibe/vibe-icon";
import { VibeDisclosure } from "@/ui/vibe/vibe-disclosure";

import type { CatalogEntry } from "./catalog-entries";
import { pluginCapabilityDetail, pluginCategoryLabel, pluginChannelLabel, pluginReviewLabel } from "./labels";
import type { Confirmation } from "./requests";

function PluginSymbol({ plugin }: { plugin: AvailablePluginStatus }) {
  if (plugin.channel === "bundled" && (isPersistedAssetSourceKind(plugin.id) || plugin.id === "plugin:tzzb")) {
    return <SourceSymbol source={{ kind: plugin.id }} />;
  }
  return <span className="portfolio-symbol" aria-hidden="true"><VibeIcon name="plugin" still /></span>;
}

function PluginStatus({ installed, update }: Pick<CatalogEntry, "installed" | "update">) {
  if (!installed) return <VibeStatusTag>未安装</VibeStatusTag>;
  if (!installed.healthy) {
    return <VibeStatusTag tone="error">{installed.version === "未构建" ? "未构建" : "文件损坏"}</VibeStatusTag>;
  }
  if (update) return <VibeStatusTag tone="signal">可更新</VibeStatusTag>;
  return installed.enabled
    ? <VibeStatusTag tone="success">已启用</VibeStatusTag>
    : <VibeStatusTag>已停用</VibeStatusTag>;
}

export function PluginChoice({ entry, current, onChoose }: {
  entry: CatalogEntry;
  current: boolean;
  onChoose(): void;
}) {
  const { plugin, installed, update } = entry;
  return (
    <VibeButton
      id={`plugin-choice-${plugin.id}`}
      className="plugin-marketplace__choice"
      variant="text"
      wrap
      aria-current={current || undefined}
      onClick={onChoose}
    >
      <PluginSymbol plugin={plugin} />
      <span className="plugin-marketplace__name">
        <strong>{plugin.channel === "bundled" ? plugin.label.replace(/ 观察钱包$/, "") : plugin.label}</strong>
        <span>{pluginCategoryLabel(plugin)}</span>
      </span>
      <PluginStatus installed={installed} update={update} />
    </VibeButton>
  );
}

function releaseConfirmation(action: "install" | "update", plugin: AvailablePluginStatus): Confirmation {
  const { id, label, version, publisher, repository, release, sha256, channel, review, license, capabilities } = plugin;
  return {
    action, id, label, version: version ?? undefined, publisher, repository, release,
    sha256, channel, review, license, capabilities,
  };
}

export function PluginDetail({
  entry,
  demoMode,
  tzzbEntry,
  blocked,
  setConfirmation,
  perform,
}: {
  entry: CatalogEntry;
  demoMode: boolean;
  tzzbEntry?: TzzbEntry;
  blocked: boolean;
  setConfirmation(confirmation: Confirmation): void;
  perform(confirmation: Confirmation): Promise<void>;
}) {
  const { plugin: p, installed, update } = entry;
  const bundled = p.channel === "bundled";
  const disabled = demoMode || blocked;
  const tzzb = bundled && p.id === "plugin:tzzb";
  const canAdd = !tzzb && installed?.healthy && installed.enabled && installed.assetSource;
  const version = p.version && p.version !== "未构建" ? `v${p.version}` : null;

  return (
    <article aria-labelledby={`plugin-${p.id}`}>
      <header className="plugin-marketplace__identity">
        <PluginSymbol plugin={p} />
        <div className="plugin-marketplace__heading">
          <h3 id={`plugin-${p.id}`}>{p.label}</h3>
          <div className="plugin-marketplace__context">
            <span>{pluginChannelLabel(p.channel)}</span>
            {version && <span>{version}</span>}
            <PluginStatus installed={installed} />
            {tzzb && !demoMode && installed?.healthy && installed.enabled &&
              <span>{tzzbEntry?.label ?? "请在本机 localhost 登录并允许回环访问后重试"}</span>}
          </div>
        </div>
        <div className="plugin-marketplace__actions">
          {!bundled && (installed ? (
            <>
              <VibeButton
                disabled={disabled}
                data-agent-confirm={`${installed.enabled ? "停用" : "启用"}插件 ${p.label}`}
                onClick={() => void perform({
                  action: installed.enabled ? "disable" : "enable", id: p.id, label: p.label,
                })}
              >
                {installed.enabled ? "停用" : "启用"}
              </VibeButton>
              {update && (
                <VibeButton
                  variant="primary"
                  disabled={disabled}
                  wrap
                  onClick={() => setConfirmation(releaseConfirmation("update", update))}
                >
                  更新至 {update.version}
                </VibeButton>
              )}
            </>
          ) : (
            <VibeButton
              variant="primary"
              disabled={disabled || !p.version}
              onClick={() => setConfirmation(releaseConfirmation("install", p))}
            >
              {p.version ? "安装" : "待发布"}
            </VibeButton>
          ))}
          {tzzb && !demoMode && tzzbEntry && installed?.healthy && installed.enabled && <>
            <TzzbGuideButton />
            <VibeLink href="/asset-sources/tzzb" prefetch={false} variant="primary">
              {tzzbEntry.manage ? "账户设置" : "连接 MCP"}
            </VibeLink>
          </>}
          {canAdd && (demoMode
            ? <VibeButton disabled>添加账户</VibeButton>
            : <VibeLink href="/asset-sources/new" variant={update ? "outline" : "primary"}>添加账户</VibeLink>)}
        </div>
      </header>
      {p.summary && <p className="plugin-marketplace__summary">{p.summary}</p>}
      {installed && !installed.healthy && (
        <p className="plugin-marketplace__warning">
          {bundled ? "官方集成不可用，请升级或重新构建 KanBan。"
            : installed.retainedVersions.length
              ? "无法读取插件文件，可在「权限与版本」中回滚。"
              : "无法读取插件文件，请检查安装或联系开发者。"}
        </p>
      )}
      <Tabs defaultValue="overview">
        <TabsList className="plugin-marketplace__tabs" aria-label={`${p.label} 详情`}>
          <TabsTab value="overview">概览</TabsTab>
          <TabsTab value="versions">权限与版本</TabsTab>
        </TabsList>
        <TabsPanel value="overview">
          <dl className="plugin-marketplace__facts">
            {bundled && <div><dt>插件类型</dt><dd>{pluginCategoryLabel(p)}</dd></div>}
            <div><dt>发布者</dt><dd>{p.publisher}</dd></div>
            <div><dt>目录状态</dt><dd>{pluginReviewLabel(p.review)}</dd></div>
            {p.license && <div><dt>许可证</dt><dd>{p.license}</dd></div>}
            {p.repository && <div><dt>项目仓库</dt><dd>{p.repository}</dd></div>}
            {p.homepage && (
              <div>
                <dt>项目主页</dt>
                <dd><VibeLink href={p.homepage} target="_blank" rel="noreferrer" variant="text" wrap>{p.homepage}</VibeLink></dd>
              </div>
            )}
          </dl>
          {!bundled && (
            <p className="plugin-marketplace__warning">
              {p.channel === "community" ? "社区收录只表示目录登记，KanBan 未审核插件代码。" : "这是未审核的第三方代码。"}
              插件会在运行 KanBan 的电脑上执行，可接触授予它的凭证。
            </p>
          )}
        </TabsPanel>
        <TabsPanel value="versions">
          <dl className="plugin-marketplace__facts">
            <div><dt>插件 ID</dt><dd><code>{p.id}</code></dd></div>
            {p.capabilities?.length ? (
              <div><dt>声明能力</dt><dd>{p.capabilities.map(pluginCapabilityDetail).join("、")}</dd></div>
            ) : bundled ? (
              <div><dt>{tzzb ? "连接方式" : "账户接入"}</dt><dd>{tzzb ? "本机只读授权（tools.read）" : p.assetSource ? "支持添加账户" : "不提供账户接入"}</dd></div>
            ) : (
              <div><dt>声明能力</dt><dd>当前目录未提供能力清单</dd></div>
            )}
            <div><dt>{installed ? "当前版本" : "发布版本"}</dt><dd>{version ?? p.version ?? "待发布"}{bundled && " · 随应用更新"}</dd></div>
            {p.release && <div><dt>Release</dt><dd>{p.release}</dd></div>}
            {p.sha256 && <div><dt>SHA-256</dt><dd><code>{p.sha256}</code></dd></div>}
          </dl>
          {!bundled && installed && (
            <>
              {installed.retainedVersions.length > 0 && (
                <VibeDisclosure className="plugin-marketplace__history" summary="查看历史版本">
                  <div className="plugin-marketplace__versions">
                    {installed.retainedVersions.map((v) => (
                      <VibeButton
                        key={v}
                        disabled={disabled}
                        size="compact"
                        variant="text"
                        wrap
                        onClick={() => setConfirmation({ action: "rollback", id: p.id, label: p.label, version: v })}
                      >
                        回滚至 {v}
                      </VibeButton>
                    ))}
                  </div>
                </VibeDisclosure>
              )}
              <VibeButton
                id={`plugin-uninstall-${p.id}`}
                disabled={disabled}
                variant="text"
                tone="danger"
                onClick={() => setConfirmation({ action: "uninstall", id: p.id, label: p.label })}
              >
                卸载
              </VibeButton>
            </>
          )}
        </TabsPanel>
      </Tabs>
    </article>
  );
}
