import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { isDeepStrictEqual } from "node:util";
import type {
  PluginInstallOrigin,
  PluginProvenance,
} from "@/domain/plugin-management";
import { comparePluginVersions } from "@/domain/plugin-version";
import { unpackPlugin } from "../../../scripts/lib/plugin-archive.mjs";
import { isExternalPluginId } from "./official";
import {
  pluginDirectoryName,
  readInstalledManifest,
  readRegisteredPlugin,
  readPluginRegistry,
  type InstalledPluginRelease,
  type PluginRegistry,
} from "./registry";
import { invokePlugin } from "./stdio-host";
import type { InstalledPluginManifest } from "./manifest";

export { comparePluginVersions } from "@/domain/plugin-version";

// The shared service and route handlers can be loaded from separate Next.js bundles.
const pluginManagementRejection = Symbol.for("kanban.plugin-management-rejection");

export class PluginManagementError extends Error {
  readonly [pluginManagementRejection] = true;

  static is(error: unknown): error is PluginManagementError {
    return error instanceof Error &&
      pluginManagementRejection in error && error[pluginManagementRejection] === true;
  }
}

const versionPattern = /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/;

export function pluginFingerprint(directory: string): string {
  const digest = createHash("sha256");
  let size = 0;
  let count = 0;
  function visit(relative: string) {
    for (const name of readdirSync(path.join(directory, relative)).sort()) {
      const child = relative ? `${relative}/${name}` : name;
      const file = path.join(directory, child);
      const stat = lstatSync(file);
      if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory())) {
        throw new PluginManagementError("插件包不能包含符号链接或特殊文件");
      }
      if (stat.isDirectory()) {
        visit(child);
        continue;
      }
      if (++count > 4000 || (size += stat.size) > 64 * 1024 * 1024) {
        throw new PluginManagementError("插件包大小超限");
      }
      digest.update(child).update("\0").update(readFileSync(file)).update("\0");
    }
  }
  visit("");
  return digest.digest("hex");
}

export interface PluginInstallInput {
  archive: Buffer;
  provenance: PluginProvenance;
  installOrigin: Exclude<PluginInstallOrigin, "bundled">;
  id?: string;
  version?: string;
  sha256?: string;
  manifest?: InstalledPluginManifest;
}

function displayPublisher(manifest: InstalledPluginManifest, provenance: PluginProvenance): string {
  if (provenance.channel === "local") return manifest.metadata?.publisher ?? "未声明发布者";
  return provenance.publisher;
}

export class PluginInstaller {
  readonly root: string;

  constructor(root: string) {
    this.root = path.resolve(root);
  }

  private async transaction<T>(
    action: (registry: PluginRegistry, staging: string) => Promise<T>,
    removedPluginId?: string,
  ): Promise<T> {
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    const lock = path.join(this.root, ".install-lock");
    try {
      mkdirSync(lock, { mode: 0o700 });
    } catch {
      throw new PluginManagementError("其他插件操作正在进行，请稍后重试");
    }
    const staging = path.join(this.root, `.staging-${randomUUID()}`);
    const temporary = path.join(this.root, `registry-${randomUUID()}.tmp`);
    const cleanup = [staging, temporary];
    try {
      writeFileSync(path.join(lock, "pid"), String(process.pid), { mode: 0o600 });
      const registry = readPluginRegistry(this.root);
      const result = await action(registry, staging);
      writeFileSync(temporary, JSON.stringify(registry, null, 2) + "\n", { mode: 0o600 });
      renameSync(temporary, path.join(this.root, "registry.json"));
      // Remove package files only after the registry no longer references them.
      if (removedPluginId) cleanup.push(path.join(this.root, pluginDirectoryName(removedPluginId)));
      return result;
    } finally {
      for (const target of [...cleanup, lock]) {
        try {
          rmSync(target, { recursive: true, force: true });
        } catch {
          // Cleanup failures must not change the operation result.
        }
      }
    }
  }

  async install(input: PluginInstallInput, updating = false): Promise<string> {
    return this.transaction(async (registry, staging) => {
      if (input.archive.length > 16 * 1024 * 1024) {
        throw new PluginManagementError("插件包不能超过 16 MiB");
      }
      let manifest: InstalledPluginManifest;
      try {
        unpackPlugin(input.archive, staging);
        manifest = readInstalledManifest(staging);
      } catch (error) {
        throw new PluginManagementError(error instanceof Error ? error.message : "插件包格式无效");
      }
      if (!isExternalPluginId(manifest.id)) {
        throw new PluginManagementError("外部插件必须使用未被官方集成占用的 plugin: ID");
      }
      const expectedOrigin = input.provenance.channel === "community"
        ? "curated-catalog"
        : input.provenance.channel === "github"
          ? "github-release"
          : input.provenance.channel === "local"
            ? "local-import"
            : null;
      const expectedReview = input.provenance.channel === "community" ? "listed" : "unreviewed";
      if (
        expectedOrigin === null ||
        input.installOrigin !== expectedOrigin ||
        input.provenance.review !== expectedReview ||
        (input.provenance.channel === "local" && (input.provenance.repository !== undefined || input.provenance.release !== undefined)) ||
        (input.provenance.channel !== "local" && (!input.provenance.repository || !input.provenance.release))
      ) throw new PluginManagementError("插件安装来源信息无效");
      const prior = registry[manifest.id];
      if (input.id !== undefined && (manifest.id !== input.id || manifest.version !== input.version)) {
        throw new PluginManagementError("下载包与发行目录不匹配");
      }
      if (input.manifest && !isDeepStrictEqual(manifest, input.manifest)) {
        throw new PluginManagementError("插件清单与安装预览不同，请重新查看并确认");
      }
      if (input.sha256 && createHash("sha256").update(input.archive).digest("hex") !== input.sha256) {
        throw new PluginManagementError("插件包 SHA-256 不匹配");
      }
      const currentRepository = prior?.versions[prior.version].provenance.repository;
      if (currentRepository && input.provenance.repository &&
          currentRepository.toLowerCase() !== input.provenance.repository.toLowerCase()) {
        throw new PluginManagementError("插件发布仓库已变化，请核对来源后卸载并重新安装");
      }
      if (updating && !prior) throw new PluginManagementError("插件未安装");
      if (prior && comparePluginVersions(manifest.version, prior.version) < 0) {
        throw new PluginManagementError("安装不能降级，请使用回滚命令");
      }
      const target = path.join(this.root, pluginDirectoryName(manifest.id), manifest.version);
      const fingerprint = pluginFingerprint(staging);
      if (existsSync(target) && pluginFingerprint(target) !== fingerprint) {
        throw new PluginManagementError("同版本插件内容不同，请提升版本号");
      }
      await this.probe(staging, manifest);
      if (pluginFingerprint(staging) !== fingerprint) {
        throw new PluginManagementError("插件启动检查期间包内容发生变化");
      }
      mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      if (!existsSync(target)) renameSync(staging, target);
      const sha256 = createHash("sha256").update(input.archive).digest("hex");
      registry[manifest.id] = {
        version: manifest.version,
        enabled: prior?.enabled ?? true,
        revision: randomUUID(),
        versions: {
          ...prior?.versions,
          [manifest.version]: {
            sha256,
            fingerprint,
            capabilities: [...manifest.capabilities],
            provenance: { ...input.provenance, publisher: displayPublisher(manifest, input.provenance) },
            installOrigin: input.installOrigin,
          },
        },
      };
      return manifest.id;
    });
  }

  async change(action: "enable" | "disable" | "uninstall" | "rollback", id: string, version?: string): Promise<void> {
    return this.transaction(async registry => {
      const current = registry[id];
      if (!current) throw new PluginManagementError("插件未安装");
      if (action === "uninstall") {
        delete registry[id];
        return;
      }
      if (action === "rollback") {
        if (!version || !versionPattern.test(version) || !current.versions[version] ||
            comparePluginVersions(version, current.version) >= 0) {
          throw new PluginManagementError("请选择已保留的更早版本");
        }
        await this.probeRegisteredVersion(id, version, current.versions[version]);
        registry[id] = { ...current, version, revision: randomUUID() };
        return;
      }
      if (action === "enable") {
        await this.probeRegisteredVersion(id, current.version, current.versions[current.version]);
      }
      registry[id] = { ...current, enabled: action === "enable", revision: randomUUID() };
    }, action === "uninstall" ? id : undefined);
  }

  private async probeRegisteredVersion(id: string, version: string, release: InstalledPluginRelease): Promise<void> {
    let pkg: ReturnType<typeof readRegisteredPlugin>;
    try {
      pkg = readRegisteredPlugin(this.root, id, version, release);
      if (pluginFingerprint(pkg.directory) !== release.fingerprint) throw new Error();
    } catch {
      throw new PluginManagementError("插件文件与安装记录不匹配，当前安装保持不变");
    }
    await this.probe(pkg.directory, pkg.manifest);
  }

  private async probe(directory: string, manifest: InstalledPluginManifest): Promise<void> {
    try {
      await invokePlugin(
        { directory, manifest, available: () => true },
        "initialize",
        {},
        { signal: AbortSignal.timeout(5000), persistCredentials: async () => { throw new Error(); } },
        undefined,
        5000,
      );
    } catch {
      throw new PluginManagementError("插件启动检查失败，当前安装保持不变");
    }
  }
}
