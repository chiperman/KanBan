import path from "node:path";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import type {
  PluginInstallOrigin,
  PluginProvenance,
} from "@/domain/plugin-management";
import { assertPluginManifest, type InstalledPluginManifest } from "./manifest";
import { isExternalPluginId, isOfficialPluginId } from "./official";
import { isRecord } from "@/shared/guards";

export interface InstalledPluginRelease {
  sha256: string;
  fingerprint: string;
  capabilities: string[];
  provenance: PluginProvenance;
  installOrigin: Exclude<PluginInstallOrigin, "bundled">;
}

export interface PluginRegistration {
  version: string;
  enabled: boolean;
  revision: string;
  versions: Record<string, InstalledPluginRelease>;
}
export type PluginRegistry = Record<string, PluginRegistration>;

const versionPattern = /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/;
const repositoryPattern = /^[a-zA-Z0-9][\w.-]*\/[a-zA-Z0-9][\w.-]*$/;
const digestPattern = /^[a-f0-9]{64}$/;

function validProvenance(value: unknown): value is PluginProvenance {
  if (!isRecord(value) || !["community", "github", "local"].includes(String(value.channel)) ||
      value.review !== (value.channel === "community" ? "listed" : "unreviewed") ||
      typeof value.publisher !== "string" || !value.publisher.trim() || value.publisher.length > 100) return false;
  if (value.repository !== undefined && (typeof value.repository !== "string" || !repositoryPattern.test(value.repository))) return false;
  if (value.release !== undefined && (typeof value.release !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/.test(value.release))) return false;
  if (value.channel === "local") return value.repository === undefined && value.release === undefined;
  return Boolean(value.repository) && Boolean(value.release);
}

function validRelease(version: string, value: unknown): value is InstalledPluginRelease {
  if (!isRecord(value) || !versionPattern.test(version) || !validProvenance(value.provenance) ||
      typeof value.sha256 !== "string" || !digestPattern.test(value.sha256) ||
      typeof value.fingerprint !== "string" || !digestPattern.test(value.fingerprint) ||
      !Array.isArray(value.capabilities) || value.capabilities.some(capability => typeof capability !== "string")) return false;
  const channel = value.provenance.channel;
  if (channel === "community") return value.installOrigin === "curated-catalog";
  if (channel === "github") return value.installOrigin === "github-release";
  return channel === "local" && value.installOrigin === "local-import";
}

function validRegistration(id: string, value: unknown): value is PluginRegistration {
  return isRecord(value) && isExternalPluginId(id) &&
    typeof value.version === "string" && typeof value.enabled === "boolean" &&
    typeof value.revision === "string" && Boolean(value.revision) &&
    isRecord(value.versions) && Object.hasOwn(value.versions, value.version) &&
    Object.entries(value.versions).every(([version, release]) => validRelease(version, release));
}

export function readInstalledManifest(directory: string): InstalledPluginManifest {
  const manifest: unknown = JSON.parse(readFileSync(path.join(directory, "manifest.json"), "utf8"));
  assertPluginManifest(manifest);
  const base = realpathSync(directory) + path.sep;
  if (!realpathSync(path.join(directory, manifest.entry)).startsWith(base)) throw new Error("插件入口越出安装目录");
  return manifest;
}

export const pluginDirectoryName = (id: string) => encodeURIComponent(id);
export function pluginRoot(dataDir: string): string { return path.join(dataDir, "source-plugins"); }
export function bundledPluginRoot(): string { return path.join(process.cwd(), "dist/plugins/packages"); }

export function readRegisteredPlugin(root: string, id: string, version: string, release: InstalledPluginRelease) {
  const directory = path.join(root, pluginDirectoryName(id), version);
  const manifest = readInstalledManifest(directory);
  if (manifest.id !== id || manifest.version !== version ||
      !isDeepStrictEqual(release.capabilities, manifest.capabilities) ||
      !statSync(path.join(directory, manifest.entry)).isFile()) {
    throw new Error("插件文件与安装记录不匹配");
  }
  return { directory, manifest };
}

export function readPluginRegistry(root: string): PluginRegistry {
  const file = path.join(root, "registry.json");
  if (!existsSync(file)) return {};
  const value: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (!isRecord(value)) throw new Error("插件注册表无效");
  const entries = Object.entries(value).filter(([id]) => !isOfficialPluginId(id));
  if (entries.some(([id, registration]) => !validRegistration(id, registration))) {
    throw new Error("插件注册表无效");
  }
  return Object.fromEntries(entries) as PluginRegistry;
}

export function installedPluginPackages(root: string) {
  let registry: PluginRegistry;
  try { registry = readPluginRegistry(root); } catch { return []; }
  return Object.entries(registry).flatMap(([id, registration]) => {
    try {
      const { version } = registration;
      const { directory, manifest } = readRegisteredPlugin(root, id, version, registration.versions[version]);
      return [{ directory, manifest, available: () => {
        try {
          const current = readPluginRegistry(root)[id];
          return current?.enabled === true && current.version === manifest.version && current.revision === registration.revision &&
            existsSync(path.join(directory, manifest.entry)) && statSync(path.join(directory, manifest.entry)).isFile();
        } catch { return false; }
      } }];
    } catch { return []; }
  });
}

/** Each process observes atomic registry changes without rebuilding database/auth/onboarding state. */
export function pluginPackageLoader(root: string): () => ReturnType<typeof installedPluginPackages> {
  let fingerprint: string | undefined, packages: ReturnType<typeof installedPluginPackages> = [];
  return () => {
    let next: string;
    try { next = readFileSync(path.join(root, "registry.json"), "utf8"); } catch { next = ""; }
    if (fingerprint !== next) {
      const previous = new Map(packages.map(p => [p.manifest.id, p]));
      let oldRegistry: PluginRegistry = {};
      try { oldRegistry = fingerprint ? JSON.parse(fingerprint) as PluginRegistry : {}; } catch { /* Invalid registry disables all. */ }
      let newRegistry: PluginRegistry = {};
      try { newRegistry = JSON.parse(next || "{}") as PluginRegistry; } catch { /* Invalid registry disables all. */ }
      packages = installedPluginPackages(root).map(p => {
        const old = previous.get(p.manifest.id);
        return old && isDeepStrictEqual(oldRegistry[p.manifest.id], newRegistry[p.manifest.id]) ? old : p;
      });
      fingerprint = next;
    }
    return packages;
  };
}

/** Read only the package directories generated by the application build. */
export type LoadedPluginPackage = {
  directory: string;
  manifest: InstalledPluginManifest;
  available: () => boolean;
};

export function bundledPluginPackages(root: string): LoadedPluginPackage[] {
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true }).flatMap(entry => {
    if (!entry.isDirectory()) return [];
    try {
      const directory = path.join(root, entry.name);
      const manifest = readInstalledManifest(directory);
      if (!isExternalPluginId(manifest.id)) return [{ directory, manifest, available: () => {
        try {
          const current = readInstalledManifest(directory);
          return isDeepStrictEqual(current, manifest) && statSync(path.join(directory, manifest.entry)).isFile();
        } catch {
          return false;
        }
      } }];
      return [];
    } catch {
      return [];
    }
  });
}

export function bundledPluginPackageLoader(root: string): () => LoadedPluginPackage[] {
  let fingerprint: string | undefined;
  let packages: ReturnType<typeof bundledPluginPackages> = [];
  return () => {
    let next = "";
    try {
      next = readdirSync(root, { withFileTypes: true })
        .filter(entry => entry.isDirectory())
        .map(entry => entry.name)
        .sort()
        .join("\n");
    } catch {
      next = "";
    }
    if (next !== fingerprint) {
      fingerprint = next;
      packages = bundledPluginPackages(root);
    }
    return packages;
  };
}

/** Runtime view of the immutable bundled packages plus enabled user packages. */
export function combinedPluginPackageLoader(
  bundledRoot: string,
  installedRoot: string,
): () => LoadedPluginPackage[] {
  const bundled = bundledPluginPackageLoader(bundledRoot);
  const installed = pluginPackageLoader(installedRoot);
  return () => {
    const byId = new Map<string, LoadedPluginPackage>();
    for (const pkg of bundled()) byId.set(pkg.manifest.id, pkg);
    for (const pkg of installed()) {
      if (!byId.has(pkg.manifest.id)) byId.set(pkg.manifest.id, pkg);
    }
    return [...byId.values()];
  };
}
