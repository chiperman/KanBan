import { isAssetSourceKind, isEvmWatchSourceKind } from "@/domain/asset-source-kinds";
import type { AvailablePluginStatus, InstalledPluginStatus } from "@/domain/plugin-management";
import { PLUGIN_SERVICES, serviceForPlugin } from "@/domain/plugin-services";
import { comparePluginVersions } from "@/domain/plugin-version";
import { SourceSymbol } from "@/ui/source-symbol";
import { VibeStatusTag } from "@/ui/vibe/vibe-data-instrument";
import { VibeIcon } from "@/ui/vibe/vibe-icon";
import { pluginChannelLabel } from "./labels";

const order = [
  PLUGIN_SERVICES.ethereumRpc.pluginId, PLUGIN_SERVICES.bscRpc.pluginId,
  PLUGIN_SERVICES.coinGecko.pluginId, "longbridge", "binance", "okx", "bitget", "bit",
];

export function catalogEntries(installed: InstalledPluginStatus[], available: AvailablePluginStatus[]) {
  const published = new Map(available.map(plugin => [plugin.id, plugin]));
  const local = new Map(installed.map(plugin => [plugin.id, plugin]));
  const plugins = new Map<string, AvailablePluginStatus>(local);
  for (const plugin of available) {
    if (!local.has(plugin.id) && plugin.channel === "community") plugins.set(plugin.id, plugin);
  }
  return [...plugins.values()].map(plugin => {
    const current = local.get(plugin.id);
    const release = published.get(plugin.id);
    const update = current && release?.channel === "community" && release.version &&
      comparePluginVersions(release.version, current.version) > 0 ? release : undefined;
    const bundled = plugin.channel === "bundled";
    const service = bundled ? serviceForPlugin(plugin.id) : undefined;
    const rank = bundled ? order.indexOf(plugin.id) : -1;
    const name = bundled && isEvmWatchSourceKind(plugin.id)
      ? plugin.label.replace(/ 观察钱包$/, "")
      : bundled && plugin.id === "longbridge" ? "长桥" : plugin.label;
    return {
      plugin, current, update, service, name, bundled,
      rank: rank < 0 ? order.length : rank,
      searchable: [plugin.label, plugin.id, plugin.summary, plugin.publisher,
        service && PLUGIN_SERVICES[service].field].join(" ").toLowerCase(),
    };
  }).sort((a, b) => a.rank - b.rank);
}

export type CatalogEntry = ReturnType<typeof catalogEntries>[number];

export function PluginSymbol({ entry }: { entry: CatalogEntry }) {
  if (entry.bundled && isAssetSourceKind(entry.plugin.id)) {
    return <SourceSymbol source={{ kind: entry.plugin.id }} />;
  }
  return <span className="portfolio-symbol" aria-hidden="true">
    {entry.service === "coinGecko"
      ? <VibeIcon name="performance" className="plugin-marketplace__price" still />
      : <VibeIcon name="plugin" still />}
  </span>;
}

export function PluginSignal({ entry }: { entry: CatalogEntry }) {
  const { current, update, plugin, bundled } = entry;
  if (current && !current.healthy) return <VibeStatusTag tone="error">
    {current.version === "未构建" ? "未构建" : "文件损坏"}
  </VibeStatusTag>;
  if (current && !current.enabled) return <VibeStatusTag tone="muted">已停用</VibeStatusTag>;
  if (update) return <VibeStatusTag tone="signal">有更新</VibeStatusTag>;
  return bundled ? null : <span className="plugin-marketplace__origin">{pluginChannelLabel(plugin.channel)}</span>;
}
