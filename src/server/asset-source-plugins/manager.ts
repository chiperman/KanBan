import { AssetSourceOnboardingError } from "../asset-source-onboarding/types";
import { isPersistedAssetSourceKind } from "@/domain/asset-source-kinds";
import type { AssetSourceRefresher, AssetSourceSummary } from "@/server/ports";
import { AssetSourcePluginUnavailableError } from "@/server/asset-sync-diagnostics";
import {
  ASSET_SOURCE_PLUGIN_PROTOCOL_VERSION,
  type AssetSourcePlugin,
  type AssetSourcePluginAuthorization,
} from "./protocol";
import { sourceAuthorizationProvider } from "./provider-id";
import { pluginAuthorizationInput } from "./manifest";
import type { AssetSourceProviderAdapter } from "@/server/asset-source-onboarding";
import type { AssetSourcePluginId } from "./protocol";
import type { LoadedPluginPackage } from "./registry";
import { assertPluginSnapshot } from "./snapshot-validation";

/** 注册及执行与持久化身份分离；构建产物缺失时不妨碍读取旧来源数据。 */
export class AssetSourcePluginManager implements AssetSourceRefresher {
  private registration?: {
    catalog: readonly LoadedPluginPackage[];
    plugins: ReadonlyMap<string, AssetSourcePlugin>;
  };

  constructor(
    private readonly load: () => readonly LoadedPluginPackage[],
    private readonly adapt: (catalog: readonly LoadedPluginPackage[]) => readonly AssetSourcePlugin[],
  ) {}

  private get plugins(): ReadonlyMap<string, AssetSourcePlugin> {
    const catalog = this.load();
    if (catalog !== this.registration?.catalog) {
      this.registration = { catalog, plugins: this.register(this.adapt(catalog)) };
    }
    return this.registration.plugins;
  }

  private register(plugins: readonly AssetSourcePlugin[]) {
    const registered = new Map<string, AssetSourcePlugin>();
    for (const plugin of plugins) {
      const manifest = plugin.manifest;
      if (!manifest || !isPersistedAssetSourceKind(manifest.id) || (manifest as { id: unknown }).id === "manual") {
        throw new Error("来源插件 ID 无效");
      }
      if (manifest.protocolVersion !== ASSET_SOURCE_PLUGIN_PROTOCOL_VERSION) throw new Error("来源插件协议版本不兼容");
      if (typeof manifest.version !== "string" || !/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(manifest.version)) throw new Error("来源插件版本无效");
      if (!Array.isArray(manifest.capabilities) || !manifest.capabilities.includes("assets.read") ||
          new Set(manifest.capabilities).size !== manifest.capabilities.length ||
          manifest.capabilities.some(capability => !["assets.read", "authorization.preview", "authorization.revalidate", "extension.call"].includes(capability)) ||
          typeof plugin.read !== "function" ||
          (manifest.capabilities.includes("authorization.preview") && typeof plugin.authorize !== "function") ||
          (manifest.capabilities.includes("authorization.revalidate") && typeof plugin.revalidate !== "function")) {
        throw new Error("来源插件能力声明无效");
      }
      if (registered.has(manifest.id)) throw new Error(`来源插件 ID 重复：${manifest.id}`);
      // Copy registration metadata so callers cannot change routing or capabilities after validation.
      registered.set(manifest.id, { ...plugin, read: plugin.read.bind(plugin), authorize: plugin.authorize?.bind(plugin), revalidate: plugin.revalidate?.bind(plugin), available: plugin.available?.bind(plugin), manifest: Object.freeze({
        ...structuredClone(manifest), capabilities: Object.freeze([...manifest.capabilities]),
      }) });
    }
    return registered;
  }

  private requirePlugin(kind: string): AssetSourcePlugin {
    const plugin = this.plugins.get(kind);
    if (!plugin || !(plugin.available?.() ?? true)) throw new AssetSourcePluginUnavailableError();
    return plugin;
  }

  assertAvailable(source: AssetSourceSummary): void {
    this.requirePlugin(source.kind);
  }

  descriptions() {
    return [...this.plugins.values()].flatMap(plugin => {
      const { id, description } = plugin.manifest;
      if (!description || !(plugin.available?.() ?? true)) return [];
      return [{ id: sourceAuthorizationProvider(id)!, description: structuredClone(description) }];
    });
  }

  providerAdapters(connect: (id: AssetSourcePluginId, authorization: AssetSourcePluginAuthorization, sourceId?: string) => Promise<void>): AssetSourceProviderAdapter[] {
    return [...this.plugins.values()].filter(p => p.manifest.description && p.authorize && p.revalidate).map(p => {
      const id = sourceAuthorizationProvider(p.manifest.id)!;
      const context = () => ({ signal: AbortSignal.timeout(60_000), persistCredentials: async () => { throw new Error("预览不能保存凭证"); } });
      const check = (result: AssetSourcePluginAuthorization) => {
        assertPluginAuthorization(result);
        return {
          provider: id, credentials: result.credentials,
          account: { id: result.account.id, label: result.account.label },
          permissions: [...result.permissions], snapshot: structuredClone(result.snapshot),
          investmentBookId: result.investmentBookId,
          ...(result.accountMode !== undefined ? { accountMode: result.accountMode } : {}),
          ...(result.scopeFingerprint !== undefined ? { scopeFingerprint: result.scopeFingerprint } : {}),
        };
      };
      const available = () => { if (!(p.available?.() ?? true)) throw new AssetSourcePluginUnavailableError(); };
      return {
        provider: id,
        authorize: async (input: unknown, observedAt: string) => {
          available();
          const result = await p.authorize!(pluginAuthorizationInput(p.manifest, input), observedAt, context());
          available(); return check(result);
        },
        revalidate: async (previous, observedAt: string) => {
          available();
          const result = await p.revalidate!(structuredClone(previous) as AssetSourcePluginAuthorization, observedAt, context());
          available(); return check(result);
        },
        connect: async (authorization, sourceId?: string) => {
          available();
          const result = check(authorization as AssetSourcePluginAuthorization);
          const connection = {
            ...result,
            ...(authorization.enrollment && { enrollment: authorization.enrollment }),
            ...(authorization.evmPreferences && { evmPreferences: authorization.evmPreferences }),
          };
          await connect(p.manifest.id, connection, sourceId);
        },
      };
    });
  }

  async refresh(input: Parameters<AssetSourceRefresher["refresh"]>[0]) {
    input.signal.throwIfAborted();
    const plugin = this.requirePlugin(input.source.kind);
    const { signal, persistCredentials, ...request } = input;
    // Plugins receive an isolated value and cannot mutate a stored source/last successful snapshot.
    const result = await plugin.read(structuredClone(request), { signal, persistCredentials });
    signal.throwIfAborted();
    if (!(plugin.available?.() ?? true)) throw new AssetSourcePluginUnavailableError();
    this.assertAvailable(input.source);
    try { assertPluginSnapshot(result?.snapshot); }
    catch { throw new SyntaxError("来源插件返回的快照无效"); }
    return { snapshot: structuredClone(result.snapshot) };
  }
}

function assertPluginAuthorization(value: unknown): asserts value is AssetSourcePluginAuthorization {
  const a = value as AssetSourcePluginAuthorization | null;
  if (!a?.account || typeof a.account.id !== "string" || !a.account.id || a.account.id.trim() !== a.account.id || a.account.id.length > 512) {
    throw new AssetSourceOnboardingError("scope-changed", "插件未提供可核对的账户标识，无法排除重复计入。请检查插件或授权后重试。");
  }
  if (typeof a.credentials !== "string" || !a.credentials || a.credentials.length > 128_000 ||
      typeof a.account.label !== "string" || !a.account.label.trim() || a.account.label.length > 300 ||
      !Array.isArray(a.permissions) || !a.permissions.length || new Set(a.permissions).size !== a.permissions.length ||
      a.permissions.some(p => !["account", "positions", "market-data", "public-address"].includes(p)) ||
      (a.accountMode !== undefined && !["classic", "uta"].includes(a.accountMode)) ||
      ![null, "us-stocks", "a-shares", "crypto"].includes(a.investmentBookId) ||
      (a.scopeFingerprint !== undefined && (typeof a.scopeFingerprint !== "string" || a.scopeFingerprint.length > 4096))) throw new Error("插件只读授权结果无效");
  assertPluginSnapshot(a.snapshot);
}
