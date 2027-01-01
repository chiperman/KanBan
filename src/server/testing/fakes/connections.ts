import { categoryBook } from "@/domain/account-portfolio";
import { assertNewSource, checkPrivateBindings } from "@/server/source-identity";
import type {
  AssetFullRefreshState,
  AssetSourceConnections,
  AssetSourceLifecycle,
  AssetSourceSummary,
  BinanceAuthorizationResult,
  BitAuthorizationResult,
  BitgetAuthorizationResult,
  Clock,
  EvmWatchAuthorizationResult,
  LongbridgeAuthorizationResult,
  OkxAuthorizationResult,
} from "@/server/ports";
import { walletRefresh } from "@/server/valuation-scope";
import type { InMemoryInvestmentBooks } from "./investments";
import { assertManualAssetRecordsWritable } from "@/domain/manual-asset-records";
import { isRefreshableAssetSource } from "@/domain/asset-sources";

export class InMemoryAssetSourceConnections implements AssetSourceConnections {
  private failMessage: string | null = null;

  constructor(
    private readonly sources: FakeAssetSources,
    private readonly cards: InMemoryAssetCardStore,
    private readonly secrets: InMemorySecretStore,
    private readonly dailySnapshots: InMemoryDailyAssetSnapshots,
    private readonly clock: Clock,
    private readonly fullRefreshState: AssetFullRefreshState,
    private readonly investmentBooks: InMemoryInvestmentBooks,
  ) {}

  failNext(message: string | undefined): void {
    this.failMessage = message ?? null;
  }

  private async connect(
    result: (
      | LongbridgeAuthorizationResult
      | BinanceAuthorizationResult
      | OkxAuthorizationResult
      | BitgetAuthorizationResult
      | BitAuthorizationResult
      | EvmWatchAuthorizationResult) & { enrollment?: import("@/domain/source-investment-book").SourceEnrollment },
    config: { kind: AssetSourceSummary["kind"]; title: string; body: string },
    reconnectSourceId?: string,
  ): Promise<void> {
    const currentSources = await this.sources.list();
    const existing = reconnectSourceId ? currentSources.find(source => source.id === reconnectSourceId) : undefined;
    if (!reconnectSourceId) assertNewSource(currentSources, config.kind, result.account.id);
    else if (!existing || existing.kind !== config.kind || existing.accountId !== result.account.id) {
      throw new Error("新授权对应的账户与原来源不一致");
    }
    await checkPrivateBindings(currentSources, config.kind, result.credentials, this.secrets, reconnectSourceId);
    const credentialReference = await this.secrets.put(result.credentials);
    if (this.failMessage) {
      const message = this.failMessage;
      this.failMessage = null;
      await this.secrets.remove(credentialReference);
      throw new Error(message);
    }
    const sourceId =
      existing?.id ??
      `test-${config.kind}-source-${currentSources.length + 1}`;
    const connected: AssetSourceSummary = {
      ...(!existing && "evmPreferences" in result && result.evmPreferences),
      ...("investmentBookId" in result && { investmentBookId: result.investmentBookId as AssetSourceSummary["investmentBookId"] }),
      ...(existing ?? {}),
      id: sourceId,
      kind: config.kind,
      label: result.account.label,
      accountId: result.account.id,
      permissions: result.permissions,
      credentialReference,
      snapshot: result.snapshot,
      lifecycle: "connected",
      sync: {
        status: "current",
        lastSuccessfulAt: result.snapshot.syncedAt,
        lastAttemptAt: result.snapshot.syncedAt,
        error: null,
      },
    };
    const updated = walletRefresh(existing, connected);
    const updatedSources: AssetSourceSummary[] = existing
      ? currentSources.map((source) =>
          source.id === sourceId ? updated : source,
        )
      : [...currentSources, updated];
    if (!existing) {
      try {
        await this.investmentBooks.registerSource(updated, this.clock.now().toISOString(), result.enrollment);
      } catch (error) {
        await this.secrets.remove(credentialReference);
        throw error;
      }
    }
    await this.sources.replaceAll(updatedSources);
    if (existing) await this.investmentBooks.resolveScopeValues(updated);
    if (!existing) {
      await this.cards.replaceAll([
        ...(await this.cards.list()),
        {
          id: `test-${config.kind}-card-${sourceId}`,
          kind: "asset",
          title: config.title,
          body: config.body,
          sourceId,
          span: 1,
        },
      ]);
    }
    const isFirstAutomaticSource = !currentSources.some(isRefreshableAssetSource);
    if (!existing) {
      await this.dailySnapshots.record(buildDailyAssetSnapshot(
        updatedSources,
        this.clock.now().toISOString(),
        new Set([sourceId]),
      ), true);
    }
    if (isFirstAutomaticSource) {
      await this.fullRefreshState.initialize(this.clock.now().toISOString());
    }
    const previousReference = existing?.credentialReference ?? null;
    if (
      previousReference !== null &&
      previousReference !== credentialReference
    ) {
      await this.secrets.remove(previousReference);
    }
  }

  connectLongbridge(result: LongbridgeAuthorizationResult): Promise<void> {
    return this.connect(result, {
      kind: "longbridge",
      title: "长桥资产",
      body: "只读证券账户",
    });
  }

  reconnectLongbridge(
    sourceId: string,
    result: LongbridgeAuthorizationResult,
  ): Promise<void> {
    return this.connect(
      result,
      {
        kind: "longbridge",
        title: "长桥资产",
        body: "只读证券账户",
      },
      sourceId,
    );
  }

  connectBinance(result: BinanceAuthorizationResult, sourceId?: string): Promise<void> {
    return this.connect(result, {
      kind: "binance",
      title: "Binance 资产",
      body: "投资产品明细、钱包守恒与覆盖状态",
    }, sourceId);
  }

  connectOkx(result: OkxAuthorizationResult, sourceId?: string): Promise<void> {
    return this.connect(result, {
      kind: "okx",
      title: "OKX 资产",
      body: "现货、资金与 Earn 只读账户",
    }, sourceId);
  }

  connectBitget(result: BitgetAuthorizationResult, sourceId?: string): Promise<void> {
    return this.connect(result, {
      kind: "bitget",
      title: "Bitget 资产",
      body: "现货、资金与 Earn 只读账户",
    }, sourceId);
  }

  connectBit(result: BitAuthorizationResult, sourceId?: string): Promise<void> {
    return this.connect(result, {
      kind: "bit",
      title: "BIT / Matrixport 资产",
      body: "Wallet 与理财产品只读账户",
    }, sourceId);
  }

  connectEvm(result: EvmWatchAuthorizationResult): Promise<void> {
    return this.connect(result, {
      kind: result.chain === "ethereum" ? "evm-watch-ethereum" : "evm-watch-bsc",
      title: result.chain === "ethereum" ? "Ethereum 观察钱包" : "BNB Smart Chain 观察钱包",
      body: result.chain === "ethereum"
        ? "公开地址 ETH 与 ERC-20 只读来源"
        : "公开地址 BNB 与 BEP-20 只读来源",
    });
  }

  reconnectEvm(
    sourceId: string,
    result: EvmWatchAuthorizationResult,
  ): Promise<void> {
    return this.connect(
      result,
      {
        kind: result.chain === "ethereum"
          ? "evm-watch-ethereum"
          : "evm-watch-bsc",
        title: result.chain === "ethereum"
          ? "Ethereum 观察钱包"
          : "BNB Smart Chain 观察钱包",
        body: result.chain === "ethereum"
          ? "公开地址 ETH 与 ERC-20 只读来源"
          : "公开地址 BNB 与 BEP-20 只读来源",
      },
      sourceId,
    );
  }
}
import { applyEvmPreferences, updateEvmTokenPreferences } from "@/domain/evm-token-preferences";
import { normalizeAssetSourceDisplayName } from "@/domain/asset-source-display-name";
import { buildDailyAssetSnapshot, shanghaiDay } from "@/domain/daily-asset-snapshots";
import { FakeAssetSources, InMemoryAssetCardStore, InMemoryDailyAssetSnapshots } from "./stores";
import { InMemorySecretStore } from "./credentials";

export class InMemoryAssetSourceLifecycle implements AssetSourceLifecycle {
  constructor(
    private readonly clock: Clock,
    private readonly sources: FakeAssetSources,
    private readonly cards: InMemoryAssetCardStore,
    private readonly secrets: InMemorySecretStore,
    private readonly dailySnapshots: InMemoryDailyAssetSnapshots,
    private readonly fullRefreshState: AssetFullRefreshState,
    private readonly investmentBooks: InMemoryInvestmentBooks,
  ) {}

  private async clearCycleWhenNoRefreshableSources(): Promise<void> {
    const hasRefreshableSource = (await this.sources.list()).some(isRefreshableAssetSource);
    if (!hasRefreshableSource) await this.fullRefreshState.clear();
  }

  async setHidden(sourceId: string, hidden: boolean): Promise<void> {
    if (!(await this.sources.list()).some((source) => source.id === sourceId)) {
      throw new Error("资产来源不存在");
    }
    const cards = await this.cards.list();
    const card = cards.find(
      (item) => item.kind === "asset" && item.sourceId === sourceId,
    );
    if (!card || card.kind !== "asset") throw new Error("资产卡片不存在");
    await this.cards.replaceAll(
      cards.map((item) => item.id === card.id ? { ...item, hidden } : item),
    );
  }

  async setAccountPortfolio(sourceId: string, value: import("@/domain/account-portfolio").AccountPortfolio): Promise<void> {
    const source = (await this.sources.list()).find(row => row.id === sourceId);
    if (!source) throw new Error("资产来源不存在");
    const investmentBookId = categoryBook(value.category);
    await this.investmentBooks.assignBook(source, investmentBookId, shanghaiDay(this.clock.now()));
    await this.sources.update({ ...source, investmentBookId, portfolio: value });
  }

  async setDisplayName(
    sourceId: string,
    displayName: string,
  ): Promise<void> {
    const sources = await this.sources.list();
    const source = sources.find((item) => item.id === sourceId);
    if (!source) throw new Error("资产来源不存在");
    const normalized = normalizeAssetSourceDisplayName(displayName);
    if (normalized === null) {
      const { displayName: _displayName, ...rest } = source;
      await this.sources.update(rest);
      return;
    }
    await this.sources.update({ ...source, displayName: normalized });
  }

  async setManualAssetClass(
    sourceId: string,
    assetClass: import("@/server/ports").ManualAssetClass | null,
  ): Promise<void> {
    const sources = await this.sources.list();
    const source = sources.find((item) => item.id === sourceId);
    if (!source) throw new Error("资产来源不存在");
    const classification = await this.investmentBooks.classifyManualSource(source, assetClass);
    await this.sources.update({ ...source, ...classification });
  }

  async setEvmTokenPreference(
    sourceId: string,
    assetKeys: string[],
    status: "included" | "ignored",
  ): Promise<void> {
    const sources = await this.sources.list();
    const source = sources.find((item) => item.id === sourceId);
    if (!source) throw new Error("资产来源不存在");
    const preferences = updateEvmTokenPreferences(
      source,
      assetKeys,
      status,
    );
    const day = shanghaiDay(this.clock.now());
    await this.investmentBooks.changeWalletScope(source, preferences, assetKeys, day);
    const updated = applyEvmPreferences(source, preferences);
    await this.sources.replaceAll(sources.map(row => row.id === sourceId ? updated : row));
    if (source.lifecycle !== "disconnected" && shanghaiDay(source.snapshot.syncedAt) === day) {
      this.dailySnapshots.revalueWallet(updated, day);
    }
  }

  async disconnect(sourceId: string): Promise<void> {
    const sources = await this.sources.list();
    const source = sources.find((item) => item.id === sourceId);
    if (!source) throw new Error("资产来源不存在");
    await this.sources.update({ ...source, lifecycle: "disconnected" });
    if (source.kind !== "manual") await this.clearCycleWhenNoRefreshableSources();
  }

  async restore(sourceId: string): Promise<void> {
    const source = (await this.sources.list()).find((item) => item.id === sourceId);
    if (!source) throw new Error("资产来源不存在");
    if (source.lifecycle !== "disconnected") {
      throw new Error(source.kind === "manual" ? "手工账户仍处于启用状态，无需恢复" : "资产来源仍处于连接状态，无需恢复");
    }
    if (source.kind !== "manual" && (
      source.credentialReference === null ||
      (await this.secrets.get(source.credentialReference)) === null
    )) {
      throw new Error(
        "原连接凭证已不存在，无法直接恢复。请重新输入原公开地址；原卡片和历史数据仍保留。",
      );
    }
    await this.sources.update({ ...source, lifecycle: "connected" });
  }

  async deleteData(sourceId: string): Promise<{ cleanupPending: boolean }> {
    const sources = await this.sources.list();
    const source = sources.find((item) => item.id === sourceId);
    if (!source) throw new Error("资产来源不存在");
    assertManualAssetRecordsWritable(source);
    await this.sources.replaceAll(sources.filter((item) => item.id !== sourceId));
    await this.cards.replaceAll(
      (await this.cards.list()).filter(
        (card) => card.kind !== "asset" || card.sourceId !== sourceId,
      ),
    );
    this.dailySnapshots.removeSource(sourceId);
    await this.investmentBooks.removeSourceData(sourceId, undefined, source);
    if (source.credentialReference !== null) {
      await this.secrets.remove(source.credentialReference);
    }
    await this.clearCycleWhenNoRefreshableSources();
    return { cleanupPending: false };
  }
}
