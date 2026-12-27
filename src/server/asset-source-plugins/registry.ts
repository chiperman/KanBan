import path from "node:path";
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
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

function readManifestBytes(file: string): Buffer {
  if (!lstatSync(file).isFile()) throw new Error("插件清单文件无效");
  return readFileSync(file);
}

const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function parseManifest(bytes: Buffer): InstalledPluginManifest {
  const manifest: unknown = JSON.parse(utf8.decode(bytes));
  assertPluginManifest(manifest);
  return manifest;
}

function checkedEntry(directory: string, entry: string): string {
  const file = path.join(directory, entry);
  const base = realpathSync.native(directory) + path.sep;
  if (!realpathSync.native(file).startsWith(base)) throw new Error("插件入口越出安装目录");
  return file;
}

export function readInstalledManifest(directory: string): InstalledPluginManifest {
  const manifest = parseManifest(readManifestBytes(path.join(directory, "manifest.json")));
  checkedEntry(directory, manifest.entry);
  return manifest;
}

// Only directory discovery uses metadata. Identical timestamps cannot prove
// that a manifest is still readable or that its contents are unchanged.
function directoryStamp(root: string) {
  const { dev, ino, size, mtimeNs, ctimeNs } = statSync(root, { bigint: true });
  return [dev, ino, size, mtimeNs, ctimeNs].join(":");
}

function packageFilesAvailable(directory: string, manifest: InstalledPluginManifest) {
  const file = path.join(directory, "manifest.json");
  let parsed: { bytes: Buffer; manifest: InstalledPluginManifest } | undefined;
  return () => {
    try {
      const bytes = readManifestBytes(file);
      if (!parsed?.bytes.equals(bytes)) {
        parsed = { bytes, manifest: parseManifest(bytes) };
      }
      return isDeepStrictEqual(parsed.manifest, manifest) &&
        statSync(checkedEntry(directory, manifest.entry)).isFile();
    } catch {
      parsed = undefined;
      return false;
    }
  };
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
  return parsePluginRegistry(readFileSync(file, "utf8"));
}

function parsePluginRegistry(raw: string): PluginRegistry {
  const value: unknown = JSON.parse(raw);
  if (!isRecord(value)) throw new Error("插件注册表无效");
  const entries = Object.entries(value).filter(([id]) => !isOfficialPluginId(id));
  if (entries.some(([id, registration]) => !validRegistration(id, registration))) {
    throw new Error("插件注册表无效");
  }
  return Object.fromEntries(entries) as PluginRegistry;
}

export type LoadedPluginPackage = {
  directory: string;
  manifest: InstalledPluginManifest;
  available: () => boolean;
};

function samePackages(previous: LoadedPluginPackage[], next: LoadedPluginPackage[]) {
  return previous.length === next.length && previous.every((pkg, index) => pkg === next[index]);
}

function installedPackage(root: string, id: string, registration: PluginRegistration): LoadedPluginPackage {
  const { version, revision } = registration;
  const { directory, manifest } = readRegisteredPlugin(root, id, version, registration.versions[version]);
  const filesAvailable = packageFilesAvailable(directory, manifest);
  return { directory, manifest, available: () => {
    try {
      const current = readPluginRegistry(root)[id];
      return current?.enabled === true && current.version === version &&
        current.revision === revision && filesAvailable();
    } catch { return false; }
  } };
}

/** Use one atomic registry read for both change detection and registration. */
export function pluginPackageLoader(root: string): () => LoadedPluginPackage[] {
  const file = path.join(root, "registry.json");
  let fingerprint: string | undefined;
  let registry: PluginRegistry = {};
  let packages: LoadedPluginPackage[] = [];
  let incomplete = false;
  return () => {
    let next: string;
    try { next = readFileSync(file, "utf8"); } catch { next = ""; }
    if (fingerprint === next && !incomplete) return packages;

    let current = registry;
    if (fingerprint !== next) {
      try { current = parsePluginRegistry(next || "{}"); } catch { current = {}; }
    }
    const previous = new Map<string, LoadedPluginPackage>(packages.map(p => [p.manifest.id, p]));
    const entries = Object.entries(current);
    const loaded = entries.flatMap(([id, registration]) => {
      const old = previous.get(id);
      if (old && isDeepStrictEqual(registry[id], registration)) return [old];
      try { return [installedPackage(root, id, registration)]; } catch { return []; }
    });
    incomplete = loaded.length !== entries.length;
    if (!samePackages(packages, loaded)) packages = loaded;
    registry = current;
    fingerprint = next;
    return packages;
  };
}

function bundledDirectories(root: string) {
  return readdirSync(root, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => path.join(root, entry.name));
}

function loadBundledPackages(directories: string[], previous: LoadedPluginPackage[] = []): LoadedPluginPackage[] {
  return directories.flatMap(directory => {
    const loaded = previous.find(pkg => pkg.directory === directory);
    if (loaded) return [loaded];
    try {
      const manifest = readInstalledManifest(directory);
      if (isExternalPluginId(manifest.id)) return [];
      return [{ directory, manifest, available: packageFilesAvailable(directory, manifest) }];
    } catch {
      return [];
    }
  });
}

export function bundledPluginPackages(root: string): LoadedPluginPackage[] {
  return existsSync(root) ? loadBundledPackages(bundledDirectories(root)) : [];
}

export function bundledPluginPackageLoader(root: string): () => LoadedPluginPackage[] {
  let stamp: string | undefined;
  let directories: string[] = [];
  let packages: LoadedPluginPackage[] = [];
  return () => {
    try {
      const next = directoryStamp(root);
      // A build can create the directory before its manifest or entry exists.
      if (next === stamp && packages.length === directories.length) return packages;
      if (next !== stamp) directories = bundledDirectories(root);
      stamp = next;
      const loaded = loadBundledPackages(directories, packages);
      if (!samePackages(packages, loaded)) packages = loaded;
    } catch {
      stamp = undefined;
      directories = [];
      if (packages.length) packages = [];
    }
    return packages;
  };
}

/** A stable catalog identifies registrations, never their live availability. */
export function combinedPluginPackageLoader(
  bundledRoot: string,
  installedRoot: string,
): () => readonly LoadedPluginPackage[] {
  const bundled = bundledPluginPackageLoader(bundledRoot);
  const installed = pluginPackageLoader(installedRoot);
  let previous: {
    bundled: LoadedPluginPackage[];
    installed: LoadedPluginPackage[];
    catalog: readonly LoadedPluginPackage[];
  } | undefined;
  return () => {
    const official = bundled();
    const external = installed();
    if (previous?.bundled !== official || previous.installed !== external) {
      const byId = new Map<string, LoadedPluginPackage>();
      for (const pkg of official) byId.set(pkg.manifest.id, pkg);
      for (const pkg of external) {
        if (!byId.has(pkg.manifest.id)) byId.set(pkg.manifest.id, pkg);
      }
      previous = { bundled: official, installed: external, catalog: Object.freeze([...byId.values()]) };
    }
    return previous.catalog;
  };
}
