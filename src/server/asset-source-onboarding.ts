import { evmNativeKey, walletAssetChoices, type EvmPreferences } from "@/domain/evm-token-preferences";
import { previewBookId, type SourceEnrollment } from "@/domain/source-investment-book";
import { AssetSourcePreviewStore } from "@/server/asset-source-onboarding/preview-store";
import {
  AssetSourceOnboardingError,
  type AssetSourceAuthorization,
  type AssetSourceOnboardingPreview,
  type AssetSourceProvider,
  type AssetSourceProviderAdapter,
  type AssetSourceReauthorization,
} from "@/server/asset-source-onboarding/types";

export { AssetSourceOnboardingError } from "@/server/asset-source-onboarding/types";
export type {
  AssetSourceAuthorization,
  AssetSourceOnboardingPreview,
  AssetSourceProvider,
  AssetSourceProviderAdapter,
} from "@/server/asset-source-onboarding/types";

/**
 * 资产来源接入的完整事务边界。
 *
 * 授权材料只在服务端 adapter、进程临时密文和最终 SecretStore 之间流转；
 * 钱包选择只公开资产标识、符号和关注状态，不公开数量或凭证。
 */
export class AssetSourceOnboarding {
  private readonly adapters = new Map<
    AssetSourceProvider,
    AssetSourceProviderAdapter
  >();
  private readonly previews: AssetSourcePreviewStore;

  constructor(
    private readonly adapterInput: AssetSourceProviderAdapter[] | (() => AssetSourceProviderAdapter[]),
    now: () => number = Date.now,
    previewTtlMs = 10 * 60_000,
  ) {
    this.previews = new AssetSourcePreviewStore(now, previewTtlMs);
    if (Array.isArray(adapterInput)) for (const adapter of adapterInput) this.adapters.set(adapter.provider, adapter);
  }

  async preview<Input>(
    provider: AssetSourceProvider,
    input: Input,
    observedAt: string,
    reauthorization?: AssetSourceReauthorization,
  ): Promise<AssetSourceOnboardingPreview> {
    const adapter = this.adapter(provider) as AssetSourceProviderAdapter<Input>;
    const authorization = await adapter.authorize(input, observedAt);
    if (authorization.provider !== provider) {
      throw new Error(`资产来源 adapter 返回了错误的平台：${authorization.provider}`);
    }
    if (
      reauthorization !== undefined &&
      authorization.account.id !== reauthorization.expectedAccountId
    ) {
      throw new Error("授权信息与原账户不一致。若要连接其他账户，请选择「添加账户」。");
    }
    const id = this.previews.remember(authorization, reauthorization);
    return this.publicPreview(provider, id)!;
  }

  publicPreview(
    provider: AssetSourceProvider,
    id: string,
  ): AssetSourceOnboardingPreview | null {
    return this.previews.publicPreview(provider, id);
  }

  cancel(provider: AssetSourceProvider, id: string): void {
    this.previews.cancel(provider, id);
  }

  async confirm(
    provider: AssetSourceProvider,
    id: string,
    observedAt: string,
    expectedReauthorizationSourceId?: string,
    enrollment?: SourceEnrollment,
    wallet?: { selection: string[] } | { existing: EvmPreferences },
  ): Promise<void> {
    await this.previews.consume(provider, id, async (original, reauthorization) => {
      const adapter = this.adapter(original.provider);
      if (
        expectedReauthorizationSourceId !== undefined &&
        reauthorization?.sourceId !== expectedReauthorizationSourceId
      ) {
        throw new AssetSourceOnboardingError(
          "preview-unavailable",
          "授权预览已失效或不属于当前账户",
        );
      }
      if (
        reauthorization !== undefined &&
        original.account.id !== reauthorization.expectedAccountId
      ) {
        throw new Error("授权信息与原账户不一致。若要连接其他账户，请选择「添加账户」。");
      }
      let evmPreferences: EvmPreferences | undefined;
      if (provider === "ethereum" || provider === "bsc") {
        const kind = provider === "ethereum" ? "evm-watch-ethereum" : "evm-watch-bsc";
        if (wallet && "existing" in wallet) {
          evmPreferences = wallet.existing;
        } else if (!reauthorization && wallet) {
          const walletSelection = wallet.selection;
          const available = new Set(walletAssetChoices({ kind, snapshot: original.snapshot }).map(item => item.sourceAsset));
          if (walletSelection.some(key => !available.has(key))) {
            throw new AssetSourceOnboardingError("scope-changed", "关注的资产不在本次预览中，请重新验证");
          }
          const native = evmNativeKey(kind);
          const selected = new Set(walletSelection);
          evmPreferences = {
            ignoredAssetKeys: selected.delete(native) ? [] : [native],
            includedAssetKeys: [...selected].sort(),
          };
        }
      }
      const revalidated = await adapter.revalidate(evmPreferences ? { ...original, evmPreferences } : original, observedAt);
      this.assertStable(
        original,
        revalidated,
        adapter.scopeChangedMessage,
      );
      if (
        reauthorization !== undefined &&
        revalidated.account.id !== reauthorization.expectedAccountId
      ) {
        throw new Error("授权信息与原账户不一致。若要连接其他账户，请选择「添加账户」。");
      }
      if (enrollment && (reauthorization || enrollment.bookId !== previewBookId(provider, revalidated.investmentBookId))) {
        throw new AssetSourceOnboardingError("scope-changed", "收益归属已变化，请重新验证账户");
      }
      const confirmed = { ...revalidated };
      delete confirmed.enrollment;
      delete confirmed.evmPreferences;
      if (evmPreferences) confirmed.evmPreferences = evmPreferences;
      if (enrollment) confirmed.enrollment = enrollment;
      await adapter.connect(confirmed, reauthorization?.sourceId);
    });
  }

  async reauthorize<Input>(
    provider: AssetSourceProvider,
    input: Input,
    sourceId: string,
    observedAt: string,
    expectedAccountId?: string,
  ): Promise<void> {
    const adapter = this.adapter(provider) as AssetSourceProviderAdapter<Input>;
    const original = await adapter.authorize(input, observedAt);
    if (original.provider !== provider) {
      throw new Error(`资产来源 adapter 返回了错误的平台：${provider}`);
    }
    if (
      expectedAccountId !== undefined &&
      original.account.id !== expectedAccountId
    ) {
      throw new Error(
        "公开地址与原账户不一致。若要观察其他地址，请选择「添加账户」。",
      );
    }
    const revalidated = await adapter.revalidate(original, observedAt);
    this.assertStable(
      original,
      revalidated,
      adapter.scopeChangedMessage,
    );
    await adapter.connect(revalidated, sourceId);
  }

  private adapter(provider: AssetSourceProvider): AssetSourceProviderAdapter {
    const adapter = typeof this.adapterInput === "function"
      ? this.adapterInput().find(a => a.provider === provider) : this.adapters.get(provider);
    if (!adapter) {
      throw new AssetSourceOnboardingError(
        "unsupported-provider",
        `暂不支持账户：${provider}`,
      );
    }
    return adapter;
  }

  private assertStable(
    original: AssetSourceAuthorization,
    revalidated: AssetSourceAuthorization,
    scopeChangedMessage = "账户范围已变化，请重新预览",
  ): void {
    const originalScope =
      original.scopeFingerprint ?? [...original.permissions].sort().join(",");
    const revalidatedScope =
      revalidated.scopeFingerprint ?? [...revalidated.permissions].sort().join(",");
    if (
      revalidated.provider !== original.provider ||
      revalidated.account.id !== original.account.id ||
      revalidated.accountMode !== original.accountMode ||
      revalidated.investmentBookId !== original.investmentBookId ||
      revalidatedScope !== originalScope
    ) {
      throw new AssetSourceOnboardingError(
        "scope-changed",
        scopeChangedMessage,
      );
    }
  }
}
