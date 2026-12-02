import bundled from "../../../plugins/registry.json" with { type: "json" };
import { PluginManagementError } from "./installation";
import { isExternalPluginId } from "./official";

export interface MarketEntry {
  id: string;
  label: string;
  summary: string;
  publisher: string;
  homepage?: string;
  license?: string;
  repository: string;
  assetSource: boolean;
}

export interface MarketRegistry {
  format: 1;
  plugins: MarketEntry[];
}

const text = (value: unknown, limit: number): value is string =>
  typeof value === "string" && value.trim().length > 0 && value.length <= limit;
const repositoryPattern = /^[a-zA-Z0-9][\w.-]*\/[a-zA-Z0-9][\w.-]*$/;

export function parseMarketRegistry(value: unknown): MarketRegistry {
  const registry = value as MarketRegistry | null;
  if (!registry || registry.format !== 1 || !Array.isArray(registry.plugins) || registry.plugins.length > 100) {
    throw new PluginManagementError("插件目录格式无效");
  }
  const ids = new Set<string>();
  const plugins = registry.plugins.map(entry => {
    if (!entry || !isExternalPluginId(entry.id) || entry.id.length > 128 || ids.has(entry.id) ||
        !text(entry.label, 80) || !text(entry.summary, 500) || !text(entry.publisher, 100) ||
        !repositoryPattern.test(entry.repository) || typeof entry.assetSource !== "boolean" ||
        (entry.homepage !== undefined && (!text(entry.homepage, 500) || !/^https:\/\//.test(entry.homepage))) ||
        (entry.license !== undefined && !text(entry.license, 100))) {
      throw new PluginManagementError("插件目录条目无效");
    }
    ids.add(entry.id);
    return {
      id: entry.id,
      label: entry.label,
      summary: entry.summary,
      publisher: entry.publisher,
      repository: entry.repository,
      assetSource: entry.assetSource,
      ...(entry.homepage ? { homepage: entry.homepage } : {}),
      ...(entry.license ? { license: entry.license } : {}),
    };
  });
  return { format: 1, plugins };
}

export const bundledMarketRegistry = parseMarketRegistry(bundled);
