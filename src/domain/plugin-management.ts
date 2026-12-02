export type PluginChannel = "bundled" | "community" | "github" | "local";
export type PluginReview = "official" | "listed" | "unreviewed";
export type PluginInstallOrigin =
  | "bundled"
  | "curated-catalog"
  | "github-release"
  | "local-import";

/** Source and review are separate. A listed plugin is still third-party code. */
export interface PluginProvenance {
  channel: PluginChannel;
  review: PluginReview;
  publisher: string;
  repository?: string;
  release?: string;
}

export interface AvailablePluginStatus {
  id: string;
  label: string;
  version: string | null;
  summary: string;
  publisher: string;
  homepage?: string;
  repository?: string;
  release?: string;
  license?: string;
  sha256?: string;
  assetSource: boolean;
  channel: PluginChannel;
  review: PluginReview;
  capabilities?: string[];
}

export interface InstalledPluginStatus extends AvailablePluginStatus {
  version: string;
  enabled: boolean;
  healthy: boolean;
  retainedVersions: string[];
  installOrigin: PluginInstallOrigin;
}

export interface PluginManagementStatus {
  repository: string;
  installed: InstalledPluginStatus[];
}

export interface PluginCatalogStatus {
  repository: string;
  release: string | null;
  notice?: string;
  plugins: AvailablePluginStatus[];
}

export interface GitHubPluginCatalog {
  repository: string;
  release: string;
  plugins: (AvailablePluginStatus & { version: string; sha256: string })[];
}

export type PluginManagementAction =
  | "install"
  | "update"
  | "enable"
  | "disable"
  | "uninstall"
  | "rollback";
