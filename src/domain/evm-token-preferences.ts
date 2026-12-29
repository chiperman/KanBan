import { isEvmWatchSourceKind } from "@/domain/asset-source-kinds";
import { decimalAdd, decimalCompare } from "@/domain/decimal";
import type { AssetHolding, AssetSnapshotCoverage, EvmUnrecognizedToken } from "@/domain/assets";
import type { AssetSourceSummary } from "@/domain/asset-sources";

const EVM_TOKEN_ASSET_KEY_PATTERN =
  /^evm:(1|56):0x[0-9a-f]{40}$/;
const EVM_NATIVE_ASSET_KEY_PATTERN = /^evm:(1|56):native$/;

type SourceWithEvmTokenPreferences = Pick<
  AssetSourceSummary,
  "kind" | "ignoredAssetKeys" | "includedAssetKeys" | "snapshot"
>;

const rejection = Symbol.for("kanban.wallet-selection-rejection");

export class InvalidEvmTokenPreferenceError extends Error {
  readonly [rejection] = true;

  static is(error: unknown): error is InvalidEvmTokenPreferenceError {
    return error instanceof Error && rejection in error && error[rejection] === true;
  }
}

export function isEvmTokenAssetKey(value: string): boolean {
  return EVM_TOKEN_ASSET_KEY_PATTERN.test(value);
}

/** EVM 观察钱包中可由所有者控制显示范围的普通资产。
 *
 * 协议头寸使用各自的 providerPositionId，不能与原生币或 ERC-20
 * 混用这个开关，避免隐藏一部分协议仓位后失去产品语义。
 */
export function isEvmManagedAssetKey(value: string): boolean {
  return (
    EVM_NATIVE_ASSET_KEY_PATTERN.test(value) ||
    isEvmTokenAssetKey(value)
  );
}

export function isEvmTokenHolding(
  sourceKind: string,
  holding: AssetHolding,
): boolean {
  return (
    isEvmWatchSourceKind(sourceKind) &&
    typeof holding.sourceAsset === "string" &&
    isEvmTokenAssetKey(holding.sourceAsset)
  );
}

export type EvmPreferences = Pick<AssetSourceSummary, "ignoredAssetKeys" | "includedAssetKeys">;

export function evmAssetFilter(preferences: EvmPreferences) {
  const ignored = ignoredAssetKeySet(preferences);
  const included = includedAssetKeySet(preferences);
  return (key: string) => !ignored.has(key) &&
    (EVM_NATIVE_ASSET_KEY_PATTERN.test(key) || included.has(key));
}

function walletPrefix(kind: string) {
  return kind === "evm-watch-ethereum" ? "evm:1:" : "evm:56:";
}

export function evmNativeKey(kind: string) {
  return walletPrefix(kind) + "native";
}

function matchesWallet(kind: string, key: string) {
  return isEvmManagedAssetKey(key) && key.startsWith(walletPrefix(kind));
}

function evmHoldingPreferences(source: SourceWithEvmTokenPreferences) {
  const followed = evmAssetFilter(source);
  function isActive(holding: AssetHolding): boolean {
    // 专用适配器识别的协议头寸不属于普通代币。
    const key = holding.sourceAsset;
    if (!key || !isEvmManagedAssetKey(key)) return !!holding.providerPositionId;
    return matchesWallet(source.kind, key) && followed(key);
  }
  return { isActive, followed };
}

function candidateFromHolding(holding: AssetHolding): EvmUnrecognizedToken | null {
  if (
    holding.sourceAsset === undefined ||
    holding.valuation.status !== "unvalued" || holding.valuation.missingPriceService
  ) {
    return null;
  }
  return {
    sourceAsset: holding.sourceAsset,
    symbol: holding.symbol,
    name: holding.name,
    quantity: holding.quantity,
    reason: holding.valuation.reason,
  };
}

export function unrecognizedEvmTokenCandidates(
  source: SourceWithEvmTokenPreferences,
): EvmUnrecognizedToken[] {
  if (!isEvmWatchSourceKind(source.kind)) return [];
  const candidates = new Map<string, EvmUnrecognizedToken>();
  for (const token of source.snapshot.unrecognizedEvmTokens ?? []) {
    if (isEvmTokenAssetKey(token.sourceAsset)) {
      candidates.set(token.sourceAsset, token);
    }
  }
  for (const holding of source.snapshot.holdings) {
    if (
      !isEvmTokenHolding(source.kind, holding) ||
      holding.valuation.status !== "unvalued"
    ) {
      continue;
    }
    const candidate = candidateFromHolding(holding);
    if (candidate !== null && !candidates.has(candidate.sourceAsset)) {
      candidates.set(candidate.sourceAsset, candidate);
    }
  }
  return [...candidates.values()].sort((left, right) =>
    left.sourceAsset.localeCompare(right.sourceAsset),
  );
}

function ignoredAssetKeySet(
  source: Pick<AssetSourceSummary, "ignoredAssetKeys">,
): Set<string> {
  return new Set(source.ignoredAssetKeys ?? []);
}

function includedAssetKeySet(
  source: Pick<AssetSourceSummary, "includedAssetKeys">,
): Set<string> {
  return new Set(source.includedAssetKeys ?? []);
}

export function effectiveEvmSnapshotCoverage(
  source: SourceWithEvmTokenPreferences,
): AssetSnapshotCoverage | undefined {
  const coverage = source.snapshot.coverage;
  if (!isEvmWatchSourceKind(source.kind) || coverage === undefined) {
    return coverage;
  }
  const products = coverage.products.filter(
    ({ product, capability }) =>
      capability !== "detailed" ||
      source.snapshot.holdings.some(
        (holding) => holding.sourceProduct === product,
      ),
  );
  const effectiveCoverage = products.length === coverage.products.length &&
      coverage.unexplainedValue === null
    ? coverage
    : { ...coverage, products, unexplainedValue: null };
  if (effectiveCoverage.excludedPositiveAccounts.length > 0) {
    return effectiveCoverage;
  }
  if (effectiveCoverage.products.some(({ capability }) => capability === "unknown")) {
    return effectiveCoverage;
  }
  const { followed, isActive } = evmHoldingPreferences(source);
  const activeUnvaluedHolding = source.snapshot.holdings.some(
    holding => holding.valuation.status === "unvalued" && isActive(holding),
  );
  const includedUnrecognizedToken = unrecognizedEvmTokenCandidates(source).some(
    ({ sourceAsset }) => followed(sourceAsset),
  );
  if (activeUnvaluedHolding || includedUnrecognizedToken) {
    return effectiveCoverage.status === "complete"
      ? { ...effectiveCoverage, status: "partial" }
      : effectiveCoverage;
  }
  if (effectiveCoverage.status === "unknown") return effectiveCoverage;
  return effectiveCoverage.status === "complete"
    ? effectiveCoverage
    : { ...effectiveCoverage, status: "complete" };
}

export function withEffectiveEvmSnapshot<T extends SourceWithEvmTokenPreferences>(
  source: T,
): T {
  if (!isEvmWatchSourceKind(source.kind)) return source;
  const coverage = effectiveEvmSnapshotCoverage(source);
  const total = portfolioSourceTotal(source);
  if (coverage === source.snapshot.coverage && total.amount === source.snapshot.total.amount) return source;
  return { ...source, snapshot: { ...source.snapshot, total, ...(coverage && { coverage }) } };
}

export function activeSourceHoldings(
  source: SourceWithEvmTokenPreferences,
): AssetHolding[] {
  return isEvmWatchSourceKind(source.kind)
    ? source.snapshot.holdings.filter(evmHoldingPreferences(source).isActive)
    : source.snapshot.holdings;
}

export function portfolioSourceTotal(
  source: SourceWithEvmTokenPreferences,
  holdings?: readonly AssetHolding[],
): AssetSourceSummary["snapshot"]["total"] {
  const { total } = source.snapshot;
  if (!isEvmWatchSourceKind(source.kind)) return total;
  // 旧快照或刚切换关注时，插件传回的合计可能仍含范围外资产。
  const amount = (holdings ?? activeSourceHoldings(source)).reduce((sum, holding) =>
    holding.valuation.status === "valued" && holding.marketValue !== null
      ? decimalAdd(sum, holding.marketValue) : sum, "0");
  return { ...total, amount };
}

export function evmAssetAmount(
  source: SourceWithEvmTokenPreferences,
  assetKey: string,
): string | null {
  const rows = source.snapshot.holdings.filter(row => row.sourceAsset === assetKey);
  if (rows.length === 0 ||
      rows.some(row => row.valuation.status !== "valued" || row.marketValue === null) ||
      source.snapshot.unrecognizedEvmTokens?.some(row => row.sourceAsset === assetKey)) {
    return null;
  }
  return decimalAdd("0", ...rows.map(row => row.marketValue!));
}

/**
 * 旧版会自动纳入所有已有估值的普通代币。切换到显式关注后，
 * 这些尚未列入 includedAssetKeys 的代币从范围内移出。
 */
export function legacyAutoIncludedEvmAssets(
  source: Pick<AssetSourceSummary, "kind" | "ignoredAssetKeys" | "includedAssetKeys"> & {
    snapshot: Pick<AssetSourceSummary["snapshot"], "holdings">;
  },
): Array<{ assetKey: string; amount: string }> {
  if (!isEvmWatchSourceKind(source.kind)) return [];
  const ignored = ignoredAssetKeySet(source);
  const included = includedAssetKeySet(source);
  const totals = new Map<string, string>();
  for (const holding of source.snapshot.holdings) {
    const key = holding.sourceAsset;
    if (!key || !isEvmTokenAssetKey(key) || !matchesWallet(source.kind, key) ||
        ignored.has(key) || included.has(key) ||
        holding.valuation.status === "unvalued" || holding.marketValue === null) {
      continue;
    }
    totals.set(key, decimalAdd(totals.get(key) ?? "0", holding.marketValue));
  }
  return [...totals]
    .filter(([, amount]) => decimalCompare(amount, "0") !== 0)
    .map(([assetKey, amount]) => ({ assetKey, amount }))
    .sort((left, right) => left.assetKey.localeCompare(right.assetKey));
}

/** 仅有数量或存在未读到余额的关注项时，不能把已估值部分的空和展示为零。 */
export function availableSourceTotal(
  source: SourceWithEvmTokenPreferences,
  holdings?: readonly AssetHolding[],
) {
  if (!isEvmWatchSourceKind(source.kind)) return source.snapshot.total;
  const active = holdings ?? activeSourceHoldings(source);
  if (!active.some(holding => holding.valuation.status === "valued" && holding.marketValue !== null) &&
      (active.length || effectiveEvmSnapshotCoverage(source)?.status === "partial")) {
    return null;
  }
  return portfolioSourceTotal(source, active);
}

export function normalizeIgnoredAssetKeys(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [
    ...new Set(
      value.filter(
        (item): item is string =>
          typeof item === "string" && isEvmManagedAssetKey(item),
      ),
    ),
  ].sort();
}

export interface EvmAssetChoice {
  sourceAsset: string;
  symbol: string | null;
  followed: boolean;
}

export function walletAssetChoices(source: SourceWithEvmTokenPreferences): EvmAssetChoice[] {
  if (!isEvmWatchSourceKind(source.kind)) return [];
  const native = evmNativeKey(source.kind);
  const choices = new Map<string, string | null>([[native, source.kind === "evm-watch-ethereum" ? "ETH" : "BNB"]]);
  for (const { sourceAsset, symbol } of [...source.snapshot.holdings, ...(source.snapshot.unrecognizedEvmTokens ?? [])]) {
    if (sourceAsset && matchesWallet(source.kind, sourceAsset) && !choices.has(sourceAsset)) choices.set(sourceAsset, symbol);
  }
  const followed = evmAssetFilter(source);
  // 余额归零后保留已关注的合约，用户仍可取消关注。
  for (const key of source.includedAssetKeys ?? []) {
    if (matchesWallet(source.kind, key) && !choices.has(key)) choices.set(key, null);
  }
  return [...choices].map(([sourceAsset, symbol]) => ({ sourceAsset, symbol, followed: followed(sourceAsset) }));
}

export function withoutEvmQuote(holding: AssetHolding): AssetHolding {
  const { quoteEvidence, previousClose, ...position } = holding;
  return { ...position, currentPrice: null, marketValue: null, sourceMarketValue: null,
    changePercent: null, platformProfit: null, valuation: { status: "unvalued", reason: "等待刷新报价" } };
}

/** 重新关注只恢复持仓数量，取价前不使用上次关注时的市值。 */
export function applyEvmPreferences(source: AssetSourceSummary, preferences: EvmPreferences): AssetSourceSummary {
  const before = evmAssetFilter(source);
  const after = evmAssetFilter(preferences);
  const holdings = source.snapshot.holdings.map((holding): AssetHolding => {
    const key = holding.sourceAsset;
    if (!key || before(key) || !after(key)) return holding;
    return withoutEvmQuote(holding);
  });
  return withEffectiveEvmSnapshot({ ...source, ...preferences, snapshot: { ...source.snapshot, holdings } });
}

export function updateEvmTokenPreferences(
  source: SourceWithEvmTokenPreferences,
  assetKeys: string[],
  status: "included" | "ignored",
): {
  ignoredAssetKeys: string[];
  includedAssetKeys: string[];
} {
  if (!isEvmWatchSourceKind(source.kind)) {
    throw new InvalidEvmTokenPreferenceError("只有 EVM 观察钱包可以设置资产关注范围");
  }
  if (assetKeys.length === 0) {
    throw new InvalidEvmTokenPreferenceError("请至少选择一个代币");
  }
  const available = new Set(walletAssetChoices(source).map(item => item.sourceAsset));
  if (assetKeys.some(key => !available.has(key))) {
    throw new InvalidEvmTokenPreferenceError("资产不属于该观察钱包");
  }
  const ignored = ignoredAssetKeySet(source);
  const included = includedAssetKeySet(source);
  for (const assetKey of assetKeys) {
    ignored.delete(assetKey);
    included.delete(assetKey);
    if (status === "ignored" && EVM_NATIVE_ASSET_KEY_PATTERN.test(assetKey)) ignored.add(assetKey);
    if (status === "included" && isEvmTokenAssetKey(assetKey)) included.add(assetKey);
  }
  return {
    ignoredAssetKeys: [...ignored].sort(),
    includedAssetKeys: [...included].sort(),
  };
}
