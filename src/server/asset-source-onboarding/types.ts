import type { AssetSourceProviderId } from "@/domain/asset-source-providers";
import type {
  AssetMoney,
  AssetPermission,
  AssetSnapshot,
  BitgetAccountMode,
} from "@/server/ports";

export type AssetSourceProvider = AssetSourceProviderId;

export interface AssetSourceAuthorization {
  evmPreferences?: import("@/domain/evm-token-preferences").EvmPreferences;
  /** 仅由所有者确认预览时附加，不接受插件代填。 */
  enrollment?: import("@/domain/source-investment-book").SourceEnrollment;
  provider: AssetSourceProvider;
  credentials: string;
  permissions: AssetPermission[];
  account: { id: string; label: string };
  snapshot: AssetSnapshot;
  accountMode?: BitgetAccountMode;
  scopeFingerprint?: string;
  investmentBookId?: import("@/domain/investment-books").InvestmentBookId | null;
}

export interface AssetSourceOnboardingPreview {
  existingAccount?: boolean;
  walletAssets?: import("@/domain/evm-token-preferences").EvmAssetChoice[];
  investmentBookId?: import("@/domain/source-investment-book").InvestmentBookId | null;
  id: string;
  provider: AssetSourceProvider;
  account: { id: string; label: string };
  permissions: AssetPermission[];
  total: AssetMoney | null;
  accountMode?: BitgetAccountMode;
}

export interface AssetSourceProviderAdapter<Input = unknown> {
  readonly provider: AssetSourceProvider;
  readonly scopeChangedMessage?: string;
  authorize(input: Input, observedAt: string): Promise<AssetSourceAuthorization>;
  revalidate(
    authorization: AssetSourceAuthorization,
    observedAt: string,
  ): Promise<AssetSourceAuthorization>;
  connect(
    authorization: AssetSourceAuthorization,
    reconnectSourceId?: string,
  ): Promise<void>;
}

export interface AssetSourceReauthorization {
  sourceId: string;
  expectedAccountId: string;
}

const rejection = Symbol.for("kanban.source-onboarding-rejection");

export class AssetSourceOnboardingError extends Error {
  readonly [rejection] = true;

  static is(error: unknown): error is AssetSourceOnboardingError {
    return error instanceof Error && rejection in error && error[rejection] === true;
  }

  constructor(
    readonly code: "unsupported-provider" | "preview-unavailable" | "preview-busy" | "scope-changed",
    message: string,
  ) {
    super(message);
  }
}
