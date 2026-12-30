import type {
  AvailablePluginStatus,
  InstalledPluginStatus,
  PluginCatalogStatus,
  PluginManagementStatus,
} from "@/domain/plugin-management";
import { comparePluginVersions } from "@/domain/plugin-version";

import { pluginCapabilityLabel, pluginCategoryLabel, pluginChannelLabel } from "./labels";

export type PluginFilter =
  | "all" | "installed" | "enabled" | "disabled" | "update" | "available" | "unhealthy"
  | "bundled" | "community" | "external";

export interface CatalogEntry {
  plugin: AvailablePluginStatus;
  installed?: InstalledPluginStatus;
  update?: AvailablePluginStatus;
}

export function catalogEntries(status: PluginManagementStatus, catalog: PluginCatalogStatus | null) {
  const entries = new Map<string, CatalogEntry>();
  for (const installed of status.installed) {
    entries.set(installed.id, { plugin: installed, installed });
  }
  // 目录也回传本机的 GitHub 和本地包。卸载后不能把缓存中的副本当成可安装的发布。
  for (const published of catalog?.plugins ?? []) {
    if (published.channel !== "community") continue;
    const entry = entries.get(published.id);
    if (!entry) {
      entries.set(published.id, { plugin: published });
    } else if (
      entry.installed && entry.installed.channel !== "bundled" && published.version &&
      comparePluginVersions(published.version, entry.installed.version) > 0
    ) {
      entry.update = published;
    }
  }
  return [...entries.values()];
}

function matchesFilter({ plugin, installed, update }: CatalogEntry, filter: PluginFilter) {
  switch (filter) {
    case "all": return true;
    case "installed": return !!installed;
    case "enabled": return installed?.healthy && installed.enabled;
    case "disabled": return installed?.healthy && !installed.enabled;
    case "unhealthy": return installed && !installed.healthy;
    case "update": return !!update;
    case "available": return !installed;
    case "bundled":
    case "community": return plugin.channel === filter;
    case "external": return plugin.channel === "local" || plugin.channel === "github";
  }
}

export function filterEntries(entries: CatalogEntry[], filter: PluginFilter, query: string) {
  const search = query.trim().toLowerCase();
  return entries.filter((entry) => {
    if (!matchesFilter(entry, filter)) return false;
    const p = entry.plugin;
    return !search || [
      p.label, p.id, p.summary, p.publisher, pluginChannelLabel(p.channel),
      pluginCategoryLabel(p), p.repository, ...(p.capabilities?.map(pluginCapabilityLabel) ?? []),
    ].join(" ").toLowerCase().includes(search);
  });
}
