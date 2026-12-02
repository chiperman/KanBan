import { createHash } from "node:crypto";
import officialCatalog from "../../../plugins/official.json" with { type: "json" };
import type {
  AvailablePluginStatus,
  GitHubPluginCatalog,
  PluginCatalogStatus,
  PluginChannel,
  PluginManagementAction,
  PluginManagementStatus,
  PluginReview,
} from "@/domain/plugin-management";
import { comparePluginVersions } from "@/domain/plugin-version";
import { MAX_PLUGIN_ARCHIVE } from "../../../scripts/lib/plugin-archive.mjs";
import { assertPluginManifest, type InstalledPluginManifest } from "./manifest";
import {
  bundledPluginPackages,
  readPluginRegistry,
  readRegisteredPlugin,
  type PluginRegistry,
} from "./registry";
import { PluginInstaller, PluginManagementError } from "./installation";
import { bundledMarketRegistry, parseMarketRegistry, type MarketEntry, type MarketRegistry } from "./market-registry";
import { parseGitHubPluginSource } from "./github-source";
import { isOfficialPluginId } from "./official";

interface CatalogEntry {
  id: string;
  label: string;
  version: string;
  asset: string;
  size: number;
  sha256: string;
  manifest: InstalledPluginManifest;
}

interface Catalog {
  release: string;
  format: number;
  protocolVersion: number;
  nodeMajor: number;
  repository: string;
  plugins: CatalogEntry[];
}

interface DownloadOptions {
  accept?: string;
  limit: number;
  timeout?: number;
}

interface PluginSelection {
  version: string;
  repository: string;
  sha256: string;
}

const repositoryPattern = /^[a-zA-Z0-9][\w.-]*\/[a-zA-Z0-9][\w.-]*$/;
const releasePattern = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/;

export class PluginDistribution {
  readonly repository: string;
  readonly installer: PluginInstaller;
  private officialCatalog?: { catalog: Catalog; at: number };
  private githubCatalogs = new Map<string, { catalog: Catalog; at: number }>();
  private market?: { registry: MarketRegistry; at: number };

  constructor(
    readonly root: string,
    private readonly bundledRoot = root,
    private readonly request: typeof fetch = fetch,
    repository = process.env.KANBAN_PLUGIN_REPOSITORY || "chiperman/KanBan",
  ) {
    if (!repositoryPattern.test(repository)) throw new PluginManagementError("插件仓库配置无效");
    this.repository = repository;
    this.installer = new PluginInstaller(root);
  }

  status(): PluginManagementStatus {
    const bundled = new Map<string, ReturnType<typeof bundledPluginPackages>[number]>(bundledPluginPackages(this.bundledRoot).map((pkg) => [pkg.manifest.id, pkg]));
    const installed = [
      ...officialCatalog.plugins.map((listed) => this.officialStatus(listed, bundled.get(listed.id))),
      ...this.externalStatuses(),
    ];
    return { repository: this.repository, installed };
  }

  async available(refresh = false): Promise<PluginCatalogStatus> {
    const market = await this.marketplace(refresh);
    const entries = new Map<string, AvailablePluginStatus>();

    for (const entry of market.registry.plugins) {
      entries.set(entry.id, this.marketEntry(entry));
    }
    for (const installed of this.externalStatuses()) {
      if (!entries.has(installed.id)) entries.set(installed.id, installed);
    }

    const repositories = [...new Set(
      [...entries.values()]
        .map((entry) => entry.repository)
        .filter((repository): repository is string => Boolean(repository)),
    )];
    const catalogs = await Promise.allSettled(repositories.map((repository) => this.githubCatalog(repository, refresh)));
    const notices = [market.notice];
    for (const [id, entry] of entries) {
      const repository = entry.repository;
      if (!repository) continue;
      const index = repositories.indexOf(repository);
      const result = catalogs[index];
      if (!result) continue;
      if (result.status === "fulfilled") {
        const published = result.value.plugins.find((plugin) => plugin.id === id);
        if (published) {
          entries.set(id, {
            ...this.availableEntry(published, repository, result.value.release, entry.channel, entry.review),
            publisher: entry.publisher,
            homepage: entry.homepage ?? published.manifest.metadata?.homepage,
            license: entry.license ?? published.manifest.metadata?.license,
          });
        }
        else notices.push(`${entry.label} 当前版本未包含在发布目录中`);
      } else {
        notices.push(`${entry.label} 暂时无法检查更新`);
      }
    }
    return {
      repository: this.repository,
      release: null,
      plugins: [...entries.values()],
      ...(notices.filter(Boolean).length ? { notice: notices.filter(Boolean).join("；") } : {}),
    };
  }

  async change(
    action: PluginManagementAction,
    id: string,
    version?: string,
    release?: string,
    expected?: { repository?: string; sha256?: string },
  ) {
    if (action !== "install" && action !== "update") {
      await this.installer.change(action, id, version);
      return this.status();
    }
    if (!version || !release || !expected?.repository || !expected.sha256) {
      throw new PluginManagementError("请先查看插件并确认安装信息");
    }

    const market = await this.marketplace(true);
    const listed = market.registry.plugins.find((entry) => entry.id === id);
    if (!listed) throw new PluginManagementError("插件不在社区收录目录中，请使用明确的 GitHub Release 地址或本地导入");
    const prior = readPluginRegistry(this.root)[id];
    if (action === "install" && prior) throw new PluginManagementError("插件已安装，请使用更新");
    const repository = listed.repository;
    const catalog = await this.githubCatalog(repository, true);
    if (catalog.release !== release) throw new PluginManagementError("插件发布版本已变化，请刷新目录后重新确认");
    const entry = catalog.plugins.find((plugin) => plugin.id === id);
    if (!entry) throw new PluginManagementError("此仓库的发行目录没有包含该插件，请联系开发者");
    await this.installEntry(
      entry,
      repository,
      {
        channel: "community",
        review: "listed",
        publisher: listed.publisher,
        repository,
        release: catalog.release,
      },
      { version, repository: expected.repository, sha256: expected.sha256 },
      action === "update",
      "curated-catalog",
    );
    return this.status();
  }

  async inspectGitHub(source: string): Promise<GitHubPluginCatalog> {
    const { repository, release } = parseGitHubPluginSource(source);
    const catalog = await this.githubCatalog(repository, true, release);
    return {
      repository,
      release: catalog.release,
      plugins: catalog.plugins
        .filter((entry) => !isOfficialPluginId(entry.id))
        .map((entry) => this.availableEntry(entry, repository, catalog.release, "github", "unreviewed")),
    };
  }

  async installGitHub(
    source: string,
    id: string,
    expected: PluginSelection,
  ) {
    const { repository, release } = parseGitHubPluginSource(source);
    if (!release || expected.repository.toLowerCase() !== repository.toLowerCase()) {
      throw new PluginManagementError("插件发布仓库或版本已变化，请重新查看");
    }
    const catalog = await this.githubCatalog(repository, true, release);
    const entry = catalog.plugins.find((plugin) => plugin.id === id);
    if (!entry) throw new PluginManagementError("此 Release 没有包含选中的插件，请重新查看");
    if (isOfficialPluginId(entry.id)) throw new PluginManagementError("官方集成随应用提供，不能从外部来源覆盖");
    await this.installEntry(
      entry,
      repository,
      {
        channel: "github",
        review: "unreviewed",
        publisher: entry.manifest.metadata?.publisher ?? "未声明发布者",
        repository,
        release,
      },
      expected,
      false,
      "github-release",
    );
    return this.status();
  }

  private officialStatus(
    listed: (typeof officialCatalog.plugins)[number],
    bundled: ReturnType<typeof bundledPluginPackages>[number] | undefined,
  ): AvailablePluginStatus & { version: string; enabled: boolean; healthy: boolean; retainedVersions: string[]; installOrigin: "bundled" } {
    const healthy = Boolean(
      bundled &&
        bundled.available() &&
        bundled.manifest.id === listed.id &&
        bundled.manifest.capabilities.includes("assets.read") === listed.assetSource,
    );
    return {
      id: listed.id,
      label: listed.label,
      summary: listed.summary,
      publisher: listed.publisher,
      homepage: listed.homepage,
      repository: this.repository,
      version: bundled?.manifest.version ?? "未构建",
      assetSource: listed.assetSource,
      channel: "bundled",
      review: "official",
      enabled: healthy,
      healthy,
      retainedVersions: [],
      installOrigin: "bundled",
    };
  }

  private externalStatuses() {
    let registry: PluginRegistry;
    try {
      registry = readPluginRegistry(this.root);
    } catch {
      return [];
    }
    return Object.entries(registry).map(([id, registration]) => {
      const { version, versions } = registration;
      const current = versions[version];
      let manifest: InstalledPluginManifest | undefined;
      let healthy = false;
      try {
        manifest = readRegisteredPlugin(this.root, id, version, current).manifest;
        healthy = true;
      } catch {
        healthy = false;
      }
      const retainedVersions = Object.keys(versions)
        .filter((candidate) => comparePluginVersions(candidate, version) < 0)
        .filter((candidate) => {
          try {
            readRegisteredPlugin(this.root, id, candidate, versions[candidate]);
            return true;
          } catch {
            return false;
          }
        })
        .sort((a, b) => comparePluginVersions(b, a));
      const { provenance } = current;
      return {
        id,
        label: manifest?.description?.label ?? id,
        version,
        summary: manifest?.metadata?.summary ?? manifest?.description?.previewScope ?? "",
        publisher: provenance.publisher,
        homepage: manifest?.metadata?.homepage,
        repository: provenance.repository,
        release: provenance.release,
        license: manifest?.metadata?.license,
        sha256: current.sha256,
        assetSource: manifest?.capabilities.includes("assets.read") ?? false,
        channel: provenance.channel,
        review: provenance.review,
        capabilities: current.capabilities,
        enabled: registration.enabled,
        healthy,
        retainedVersions,
        installOrigin: current.installOrigin,
      };
    });
  }

  private marketEntry(entry: MarketEntry): AvailablePluginStatus {
    return {
      id: entry.id,
      label: entry.label,
      version: null,
      summary: entry.summary,
      publisher: entry.publisher,
      homepage: entry.homepage,
      repository: entry.repository,
      license: entry.license,
      assetSource: entry.assetSource,
      channel: "community",
      review: "listed",
    };
  }

  private availableEntry(
    entry: CatalogEntry,
    repository: string,
    release: string,
    channel: PluginChannel,
    review: PluginReview,
  ): AvailablePluginStatus & { version: string; sha256: string } {
    return {
      id: entry.id,
      label: entry.label,
      version: entry.version,
      summary: entry.manifest.metadata?.summary ?? entry.manifest.description?.previewScope ?? "",
      publisher: entry.manifest.metadata?.publisher ?? "未声明发布者",
      homepage: entry.manifest.metadata?.homepage,
      license: entry.manifest.metadata?.license,
      repository,
      release,
      sha256: entry.sha256,
      assetSource: entry.manifest.capabilities.includes("assets.read"),
      channel,
      review,
      capabilities: [...entry.manifest.capabilities],
    };
  }

  private async installEntry(
    entry: CatalogEntry,
    repository: string,
    provenance: { channel: Exclude<PluginChannel, "bundled">; review: Exclude<PluginReview, "official">; publisher: string; repository?: string; release?: string },
    expected: PluginSelection,
    updating: boolean,
    installOrigin: Exclude<"curated-catalog" | "github-release" | "local-import", "local-import">,
  ) {
    if (entry.version !== expected.version) throw new PluginManagementError("插件版本已变化，请刷新目录后重新确认");
    if (
      expected.repository.toLowerCase() !== repository.toLowerCase() || expected.sha256 !== entry.sha256
    ) throw new PluginManagementError("插件发布来源或内容已变化，请重新查看并确认");
    const archive = await this.download(
      this.assetUrl(provenance.release ?? "", entry.asset, repository),
      { limit: MAX_PLUGIN_ARCHIVE },
    );
    if (
      archive.length !== entry.size ||
      createHash("sha256").update(archive).digest("hex") !== entry.sha256
    ) throw new PluginManagementError("下载包校验失败，请重新下载");
    await this.installer.install({
      archive,
      id: entry.id,
      version: entry.version,
      sha256: entry.sha256,
      manifest: entry.manifest,
      provenance: { ...provenance, publisher: provenance.publisher },
      installOrigin,
    }, updating);
  }

  private async githubCatalog(repository: string, refresh: boolean, requested?: string): Promise<Catalog> {
    if (!repositoryPattern.test(repository)) throw new PluginManagementError("插件仓库配置无效");
    if (requested && !releasePattern.test(requested)) throw new PluginManagementError("插件 Release 地址无效");
    if (repository.toLowerCase() === this.repository.toLowerCase()) {
      return this.officialCatalogFromRelease(refresh, requested);
    }
    const key = `${repository.toLowerCase()}#${requested ?? ""}`;
    const cached = this.githubCatalogs.get(key);
    if (!refresh && cached && Date.now() - cached.at < 300_000) return cached.catalog;
    let release = requested;
    if (!release) {
      const releases = await this.githubReleases(repository);
      release = releases.find((candidate) => candidate.assets.some((asset) => asset.name === "catalog.json"))?.tag;
    }
    if (!release) throw new PluginManagementError("此仓库尚未发布 KanBan 插件目录");
    const catalog = this.parseCatalog(
      JSON.parse((await this.download(this.assetUrl(release, "catalog.json", repository), { limit: 512 * 1024, timeout: 8_000 })).toString("utf8")),
      repository,
      release,
      false,
    );
    this.githubCatalogs.set(key, { catalog, at: Date.now() });
    return catalog;
  }

  private async officialCatalogFromRelease(refresh: boolean, requested?: string): Promise<Catalog> {
    if (requested && !/^plugins-v\d+\.\d+\.\d+$/.test(requested)) throw new PluginManagementError("官方发行版本格式无效");
    if (!refresh && this.officialCatalog && (!requested || requested === this.officialCatalog.catalog.release) && Date.now() - this.officialCatalog.at < 300_000) {
      return this.officialCatalog.catalog;
    }
    const releases = await this.githubReleases(this.repository);
    const release = requested ?? releases
      .filter((candidate) => /^plugins-v\d+\.\d+\.\d+$/.test(candidate.tag))
      .sort((a, b) => comparePluginVersions(b.tag.slice(9), a.tag.slice(9)))[0]?.tag;
    if (!release) throw new PluginManagementError("尚未发布官方插件目录");
    const catalog = this.parseCatalog(
      JSON.parse((await this.download(this.assetUrl(release, "catalog.json"), { limit: 512 * 1024, timeout: 8_000 })).toString("utf8")),
      this.repository,
      release,
      true,
    );
    this.officialCatalog = { catalog, at: Date.now() };
    return catalog;
  }

  private async marketplace(refresh: boolean): Promise<{ registry: MarketRegistry; notice?: string }> {
    if (!refresh && this.market && Date.now() - this.market.at < 300_000) return { registry: this.market.registry };
    try {
      const raw = await this.download(
        `https://raw.githubusercontent.com/${this.repository}/main/plugins/registry.json`,
        { limit: 512 * 1024, timeout: 8_000 },
      );
      const registry = parseMarketRegistry(JSON.parse(raw.toString("utf8")));
      this.market = { registry, at: Date.now() };
      return { registry };
    } catch {
      return {
        registry: this.market?.registry ?? bundledMarketRegistry,
        notice: "暂时无法刷新社区目录，显示本地已知目录",
      };
    }
  }

  private async githubReleases(repository: string): Promise<{ tag: string; assets: { name: string }[] }[]> {
    const raw: unknown = JSON.parse((await this.download(
      `https://api.github.com/repos/${repository}/releases?per_page=100`,
      { accept: "application/vnd.github+json", limit: 2 * 1024 * 1024, timeout: 8_000 },
    )).toString("utf8"));
    if (!Array.isArray(raw)) throw new PluginManagementError("GitHub 发行列表无效");
    return raw.flatMap((release) => {
      if (
        !release ||
        release.draft !== false ||
        release.prerelease !== false ||
        typeof release.tag_name !== "string" ||
        !releasePattern.test(release.tag_name) ||
        !Array.isArray(release.assets)
      ) return [];
      return [{ tag: release.tag_name, assets: release.assets.flatMap((asset: { name?: unknown }) => typeof asset.name === "string" ? [{ name: asset.name }] : []) }];
    });
  }

  private assetUrl(release: string, asset: string, repository = this.repository) {
    return `https://github.com/${repository}/releases/download/${encodeURIComponent(release)}/${encodeURIComponent(asset)}`;
  }

  private async download(url: string, options: DownloadOptions): Promise<Buffer> {
    try {
      const response = await this.request(url, {
        signal: AbortSignal.timeout(options.timeout ?? 30_000),
        headers: { Accept: options.accept ?? "application/octet-stream" },
        cache: "no-store",
      });
      if (!response.ok || !response.body) {
        throw new PluginManagementError(response.status === 404 ? "尚未发布此插件版本" : `插件服务器暂不可用（${response.status}）`);
      }
      const contentLength = Number(response.headers.get("content-length"));
      if (Number.isFinite(contentLength) && contentLength > options.limit) throw new PluginManagementError("下载内容超出大小限制");
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > options.limit) throw new PluginManagementError("下载内容超出大小限制");
          chunks.push(value);
        }
      } finally {
        await reader.cancel().catch(() => undefined);
      }
      return Buffer.concat(chunks);
    } catch (error) {
      if (PluginManagementError.is(error)) throw error;
      throw new PluginManagementError("无法连接插件服务器，请检查网络后重试");
    }
  }

  private parseCatalog(raw: unknown, repository: string, release: string, official: boolean): Catalog {
    const catalog = raw as Catalog | null;
    if (
      !catalog ||
      catalog.format !== 1 ||
      catalog.protocolVersion !== 1 ||
      catalog.nodeMajor !== Number(process.versions.node.split(".")[0]) ||
      typeof catalog.repository !== "string" ||
      catalog.repository.toLowerCase() !== repository.toLowerCase() ||
      catalog.release !== release ||
      !Array.isArray(catalog.plugins) ||
      catalog.plugins.length === 0 ||
      catalog.plugins.length > 100
    ) throw new PluginManagementError("插件目录与当前系统不兼容");
    const ids = new Set<string>();
    const assets = new Set<string>();
    for (const entry of catalog.plugins) {
      try { assertPluginManifest(entry?.manifest); } catch { throw new PluginManagementError("插件发行目录的清单无效，请联系开发者"); }
      if (
        entry.id !== entry.manifest.id ||
        entry.version !== entry.manifest.version ||
        typeof entry.label !== "string" ||
        !entry.label.trim() ||
        entry.label.length > 80 ||
        typeof entry.asset !== "string" ||
        !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*\.tar\.gz$/.test(entry.asset) ||
        typeof entry.sha256 !== "string" ||
        !/^[a-f0-9]{64}$/.test(entry.sha256) ||
        !Number.isInteger(entry.size) ||
        entry.size < 1 ||
        entry.size > MAX_PLUGIN_ARCHIVE ||
        ids.has(entry.id) ||
        assets.has(entry.asset)
      ) throw new PluginManagementError("插件目录无效");
      if (!official && (isOfficialPluginId(entry.id) || !entry.id.startsWith("plugin:"))) {
        throw new PluginManagementError("第三方插件须使用自己的 plugin: ID，不能替换官方插件");
      }
      ids.add(entry.id);
      assets.add(entry.asset);
    }
    return catalog;
  }
}
