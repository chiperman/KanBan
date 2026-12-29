import type { AvailablePluginStatus } from "@/domain/plugin-management";
import { PLUGIN_SERVICES } from "@/domain/plugin-services";
import { VibeButton, VibeLink } from "@/ui/vibe/vibe-button";
import { VibeDisclosure } from "@/ui/vibe/vibe-disclosure";
import { VibeIcon } from "@/ui/vibe/vibe-icon";
import { VibeNotice } from "@/ui/vibe/vibe-notice";

import { type CatalogEntry, PluginSignal, PluginSymbol } from "./catalog-entry";
import { pluginCapabilityLabel, pluginChannelLabel, pluginReviewLabel } from "./labels";
import type { Confirmation } from "./requests";
import { PluginServiceButton, type useServiceStatus } from "./service-settings";

function PluginInfo({ entry }: { entry: CatalogEntry }) {
  const { plugin, current, bundled } = entry;
  const version = plugin.version;
  return <VibeDisclosure className="plugin-marketplace__info" summary={
    <>插件信息<VibeIcon name="chevron" still /></>
  }>
    <dl className="plugin-marketplace__meta">
      <div><dt>来源</dt><dd>{pluginChannelLabel(plugin.channel)}</dd></div>
      {!bundled && <>
        <div><dt>发布者</dt><dd>{plugin.publisher}</dd></div>
        <div><dt>目录状态</dt><dd>{pluginReviewLabel(plugin.review)}</dd></div>
      </>}
      {version && <div><dt>版本</dt><dd>{version === "未构建" ? version : `v${version}`}</dd></div>}
      <div><dt>状态</dt><dd>{!current ? "未安装" : !current.healthy ? "不可用" : current.enabled ? "已启用" : "已停用"}</dd></div>
      {plugin.license && <div><dt>许可证</dt><dd>{plugin.license}</dd></div>}
      {!!plugin.capabilities?.length && <div>
        <dt>声明能力</dt><dd>{plugin.capabilities.map(pluginCapabilityLabel).join("、")}</dd>
      </div>}
      {plugin.homepage && <div>
        <dt>项目主页</dt><dd><VibeLink href={plugin.homepage} target="_blank" rel="noreferrer" variant="text">
          打开<VibeIcon name="arrow-up-right" />
        </VibeLink></dd>
      </div>}
    </dl>
  </VibeDisclosure>;
}

function releaseConfirmation(action: "install" | "update", release: AvailablePluginStatus): Confirmation {
  const { id, label, version, publisher, repository, sha256, channel, review, license, capabilities } = release;
  return { action, id, label, version: version ?? undefined, publisher, repository,
    release: release.release, sha256, channel, review, license, capabilities };
}

export function PluginDetail({
  entry, accountCount, services, onOpenSettings, demoMode, blocked, setConfirmation, perform,
}: {
  entry: CatalogEntry;
  accountCount: number;
  services: ReturnType<typeof useServiceStatus>;
  onOpenSettings(): void;
  demoMode: boolean;
  blocked: boolean;
  setConfirmation(confirmation: Confirmation): void;
  perform(confirmation: Confirmation): Promise<void>;
}) {
  const { plugin, current, service, bundled, update } = entry;
  const { label, id } = plugin;
  const available = current?.enabled && current.healthy;
  const connection = service && services.data?.[service];
  const summary = bundled && available && plugin.assetSource
    ? plugin.summary.replace(/（(?:公开地址)?只读）$/, "") : plugin.summary;

  return <article className="plugin-marketplace__detail" aria-labelledby="plugin-detail-name">
    <header className="plugin-marketplace__heading">
      <PluginSymbol entry={entry} />
      <div>
        <h2 id="plugin-detail-name">{label}</h2>
        {summary && <p>{summary}</p>}
      </div>
      <PluginSignal entry={entry} />
    </header>
    {current && !current.healthy && <VibeNotice tone="error" role="alert">
      {bundled ? "此集成暂不可用。请检查应用是否已完整构建。" : "无法读取插件文件。请回滚到可用版本或重新安装。"}
    </VibeNotice>}
    {available && service && !demoMode && <div className="plugin-marketplace__row">
      <div>
        <strong>{PLUGIN_SERVICES[service].field}</strong>
        <p role="status">{services.error || (!connection ? "正在读取…" : !connection.configured ? "未配置"
          : connection.verifiedAt ? "已验证" : "已配置")}</p>
      </div>
      {services.error ? <VibeButton variant="text" onClick={services.reload}>重试</VibeButton>
        : <PluginServiceButton service={service} disabled={blocked} catalog={services} onOpen={onOpenSettings} />}
    </div>}
    {available && current.assetSource && !demoMode && <div className="plugin-marketplace__row">
      <strong>{accountCount ? `已连接 ${accountCount} 个账户` : "未连接账户"}</strong>
      <VibeLink href={`/asset-sources/new?plugin=${encodeURIComponent(id)}`} variant="text">
        添加账户<VibeIcon name="arrow-right" />
      </VibeLink>
    </div>}
    {!bundled && <div className="plugin-marketplace__row plugin-marketplace__actions">
      {!current ? <VibeButton
        disabled={blocked || !plugin.version}
        onClick={() => setConfirmation(releaseConfirmation("install", plugin))}
      >{plugin.version ? "安装" : "待发布"}</VibeButton> : <>
        {update && <VibeButton disabled={blocked} wrap
          onClick={() => setConfirmation(releaseConfirmation("update", update))}>
          更新至 {update.version}
        </VibeButton>}
        {(current.healthy || current.enabled) && <VibeButton disabled={blocked}
          onClick={() => void perform({ action: current.enabled ? "disable" : "enable", id, label })}>
          {current.enabled ? "停用" : "启用"}
        </VibeButton>}
        <VibeButton id={`plugin-uninstall-${id}`} disabled={blocked} variant="text" tone="danger"
          onClick={() => setConfirmation({ action: "uninstall", id, label })}>卸载</VibeButton>
      </>}
    </div>}
    <PluginInfo entry={entry} />
    {!!current?.retainedVersions.length && <VibeDisclosure className="plugin-marketplace__info"
      summary={<>历史版本<VibeIcon name="chevron" still /></>}>
      <div className="plugin-marketplace__actions">
        {current.retainedVersions.map(version => <VibeButton key={version} disabled={blocked}
          variant="text" wrap onClick={() => setConfirmation({ action: "rollback", id, label, version })}>
          回滚至 {version}
        </VibeButton>)}
      </div>
    </VibeDisclosure>}
  </article>;
}
