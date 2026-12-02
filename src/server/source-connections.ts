import { randomUUID } from "node:crypto";
import { normalizeAssetSourceDisplayName } from "@/domain/asset-source-display-name";
import { updateEvmTokenPreferences } from "@/domain/evm-token-preferences";
import { isLongbridgeExternalReference } from "@/server/asset-sources/longbridge-connection";
import { SystemClock } from "@/server/clock";
import type { LongbridgeAccountIdentity } from "@/server/asset-sources/longbridge-keychain-sdk";
import type { TransactionalSecretStore } from "@/server/credentials/secret-store";
import type { AssetSourceExternalCleanup } from "@/server/persistence/contracts";
import type {
  AssetCardDatabase,
  AssetSourceExternalCleanupDatabase,
  AssetSourceConnectionDatabase,
  AssetSourceDatabase,
} from "@/server/persistence/contracts";
import type { SourceAuthorizationResult, SourceConnectionKind } from "@/server/persistence/source-record";
import { connectedSourceKind } from "@/server/persistence/source-record";
import type { AssetFullRefreshState, AssetSourceConnections, AssetSourceDeletionResult, AssetSourceLifecycle, BinanceAuthorizationResult, BitAuthorizationResult, BitgetAuthorizationResult, Clock, EvmWatchAuthorizationResult, LongbridgeAuthorizationResult, ManualAssetClass, OkxAuthorizationResult, SecretStore } from "@/server/ports";

export class DatabaseAssetSourceLifecycle implements AssetSourceLifecycle {
  constructor(
    private readonly database: AssetCardDatabase & AssetSourceDatabase & AssetSourceExternalCleanupDatabase,
    private readonly secrets: SecretStore,
    private readonly longbridgeArchive?: {
      account(sourceId: string): LongbridgeAccountIdentity | null;
      remove(account: LongbridgeAccountIdentity): Promise<void>;
    },
  ) {}

  setHidden(sourceId: string, hidden: boolean): Promise<void> {
    return this.database.setAssetCardHidden(sourceId, hidden);
  }

  setDisplayName(sourceId: string, displayName: string): Promise<void> {
    return this.database.setAssetSourceDisplayName(
      sourceId,
      normalizeAssetSourceDisplayName(displayName),
    );
  }

  setManualAssetClass(
    sourceId: string,
    assetClass: ManualAssetClass | null,
  ): Promise<void> {
    return this.database.setAssetSourceManualClass(sourceId, assetClass);
  }

  async setEvmTokenPreference(
    sourceId: string,
    assetKeys: string[],
    status: "included" | "ignored" | "unrecognized",
  ): Promise<void> {
    const source = (await this.database.listSources()).find(
      (item) => item.id === sourceId,
    );
    if (!source) throw new Error("资产来源不存在");
    const preferences = updateEvmTokenPreferences(
      source,
      assetKeys,
      status,
    );
    await this.database.setAssetSourceEvmTokenPreferences(
      sourceId,
      preferences.ignoredAssetKeys,
      preferences.includedAssetKeys,
    );
  }

  async disconnect(sourceId: string): Promise<void> {
    const source = (await this.database.listSources()).find(
      (item) => item.id === sourceId,
    );
    if (!source) throw new Error("资产来源不存在");
    if (source.kind === "manual") {
      throw new Error("手工资产记录不支持断开");
    }
    await this.database.disconnectAssetSource(sourceId);
  }

  async restore(sourceId: string): Promise<void> {
    const source = (await this.database.listSources()).find(
      (item) => item.id === sourceId,
    );
    if (!source) throw new Error("资产来源不存在");
    if (source.kind === "manual") {
      throw new Error("手工资产记录不支持恢复连接");
    }
    if (source.lifecycle !== "disconnected") {
      throw new Error("资产来源仍处于连接状态，无需恢复");
    }
    if (
      source.credentialReference === null ||
      (!isLongbridgeExternalReference(source.credentialReference) && (await this.secrets.get(source.credentialReference)) === null)
    ) {
      throw new Error(
        "原连接凭证已不存在，无法直接恢复。请重新输入原公开地址；原卡片和历史数据仍保留。",
      );
    }
    await this.database.restoreAssetSource(sourceId, source.credentialReference);
  }

  private sameLongbridgeAccount(
    left: LongbridgeAccountIdentity,
    right: LongbridgeAccountIdentity,
  ): boolean {
    return left.memberId === right.memberId && left.accountChannel === right.accountChannel;
  }

  private async cleanExternalResources(cleanup: AssetSourceExternalCleanup): Promise<void> {
    const currentSources = await this.database.listSources();
    const current = currentSources.find(
      (source) => source.id === cleanup.sourceId,
    );
    if (
      cleanup.credentialReference !== null &&
      current?.credentialReference !== cleanup.credentialReference
    ) {
      await this.secrets.remove(cleanup.credentialReference);
    }
    if (cleanup.longbridgeAccount !== null && this.longbridgeArchive) {
      const cleanupAccount = cleanup.longbridgeAccount;
      const sourceWasReconnectedToSameAccount = currentSources.some((source) => {
        if (source.kind !== "longbridge") return false;
        const currentAccount = this.longbridgeArchive?.account(source.id);
        return currentAccount !== null && currentAccount !== undefined &&
          this.sameLongbridgeAccount(currentAccount, cleanupAccount);
      });
      if (!sourceWasReconnectedToSameAccount) {
        await this.longbridgeArchive.remove(cleanup.longbridgeAccount);
      }
    }
    await this.database.completeAssetSourceCleanup(cleanup.id);
  }

  /** 删除后的外部资源清理可重复执行；单个来源失败不阻塞其他待清理记录。 */
  async retryPendingExternalCleanups(): Promise<boolean> {
    let pending: AssetSourceExternalCleanup[];
    try {
      pending = await this.database.listPendingAssetSourceCleanups();
    } catch {
      return true;
    }
    let hasPendingFailure = false;
    for (const cleanup of pending) {
      try {
        await this.cleanExternalResources(cleanup);
      } catch {
        hasPendingFailure = true;
      }
    }
    return hasPendingFailure;
  }

  async deleteData(sourceId: string): Promise<AssetSourceDeletionResult> {
    const source = (await this.database.listSources()).find((item) => item.id === sourceId);
    if (!source) throw new Error("资产来源不存在");
    const account = source.kind === "longbridge" ? this.longbridgeArchive?.account(sourceId) ?? null : null;
    const credentialReference = source.credentialReference !== null &&
      !isLongbridgeExternalReference(source.credentialReference)
      ? source.credentialReference
      : null;
    const cleanup = credentialReference !== null || account !== null
      ? {
        id: randomUUID(),
        sourceId,
        credentialReference,
        longbridgeAccount: account,
      }
      : undefined;
    await this.database.deleteAssetSourceData(sourceId, cleanup);
    return {
      cleanupPending: await this.retryPendingExternalCleanups(),
    };
  }
}

export class DatabaseAssetSourceConnections implements AssetSourceConnections {
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly database: AssetSourceConnectionDatabase &
      AssetSourceDatabase & AssetSourceExternalCleanupDatabase,
    private readonly secrets: TransactionalSecretStore,
    private readonly ready: Promise<void> = Promise.resolve(),
    private readonly clock: Clock = new SystemClock(),
    private readonly fullRefreshState: AssetFullRefreshState,
  ) {}

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.queue.then(operation);
    this.queue = run.then(() => undefined, () => undefined);
    return run;
  }

  private async hasNoAutomaticSources(): Promise<boolean> {
    return !(await this.database.listSources()).some(
      (source) =>
        source.kind !== "manual" &&
        source.lifecycle !== "disconnected" &&
        source.credentialReference !== null,
    );
  }

  private async initializeRefreshCycle(attemptedAt: string): Promise<void> {
    try {
      await this.fullRefreshState.initialize(attemptedAt);
    } catch {
      console.warn("来源已保存，但刷新周期状态初始化失败，将在下一次刷新时重试。");
    }
  }

  private async connect(
    sourceKind: SourceConnectionKind,
    result: SourceAuthorizationResult,
    save: (credentialReference: string, capturedAt: string) => Promise<void>,
  ) {
    await this.ready;
    const capturedAt = this.clock.now().toISOString();
    const usesKeychainReference =
      sourceKind === "longbridge" &&
      isLongbridgeExternalReference(result.credentials);
    const credentialReference = usesKeychainReference
      ? result.credentials
      : await this.secrets.stage(result.credentials);
    let isFirstAutomaticSource: boolean;
    try {
      isFirstAutomaticSource = await this.hasNoAutomaticSources();
      await save(credentialReference, capturedAt);
    } catch (error) {
      if (usesKeychainReference) throw error;
      try {
        await this.secrets.remove(credentialReference);
      } catch (cleanupError) {
        throw new AggregateError(
          [error, cleanupError],
          "资产来源写入失败，待回收凭证将在启动恢复时清理",
        );
      }
      throw error;
    }
    if (!usesKeychainReference) {
      try {
        await this.secrets.commit(credentialReference);
      } catch (error) {
        try {
          const source = (await this.database.listSources()).find(
            (item) => item.credentialReference === credentialReference,
          );
          if (source) await this.database.deleteAssetSourceData(source.id);
          await this.secrets.remove(credentialReference);
        } catch (cleanupError) {
          throw new AggregateError(
            [error, cleanupError],
            "凭证提交失败，资产来源补偿回滚也未能完成",
          );
        }
        throw error;
      }
    }
    if (isFirstAutomaticSource) {
      await this.initializeRefreshCycle(capturedAt);
    }
  }

  private async replaceExisting(
    sourceId: string,
    sourceKind: SourceConnectionKind,
    result: SourceAuthorizationResult,
  ): Promise<void> {
    await this.ready;
    const isFirstAutomaticSource = await this.hasNoAutomaticSources();
    const capturedAt = this.clock.now().toISOString();
    const usesKeychainReference =
      sourceKind === "longbridge" &&
      isLongbridgeExternalReference(result.credentials);
    const credentialReference = usesKeychainReference
      ? result.credentials
      : await this.secrets.stage(result.credentials);
    if (!usesKeychainReference) {
      try {
        await this.secrets.commit(credentialReference);
      } catch (error) {
        try {
          await this.removeOrRecordCredential(sourceId, credentialReference);
        } catch (cleanupError) {
          throw new AggregateError(
            [error, cleanupError],
            "凭证提交失败，补偿回收也未能完成",
          );
        }
        throw error;
      }
    }

    try {
      await this.database.reconnectAssetSource(
        sourceId,
        sourceKind,
        result,
        credentialReference,
      );
    } catch (error) {
      if (!usesKeychainReference) {
        try {
          await this.removeOrRecordCredential(sourceId, credentialReference);
        } catch (cleanupError) {
          throw new AggregateError(
            [error, cleanupError],
            "来源重连失败，新的凭证已登记待清理",
          );
        }
      }
      throw error;
    }
    if (isFirstAutomaticSource) {
      await this.initializeRefreshCycle(capturedAt);
    }
  }

  private async removeOrRecordCredential(
    sourceId: string,
    credentialReference: string,
  ): Promise<void> {
    try {
      await this.secrets.remove(credentialReference);
    } catch (cleanupError) {
      const cleanup: AssetSourceExternalCleanup = {
        id: randomUUID(),
        sourceId,
        credentialReference,
        longbridgeAccount: null,
      };
      try {
        await this.database.recordPendingAssetSourceCleanup(cleanup);
      } catch (recordError) {
        throw new AggregateError(
          [cleanupError, recordError],
          "凭证删除失败，待清理记录也未能保存",
        );
      }
      throw new Error("凭证删除失败，已登记待清理", { cause: cleanupError });
    }
  }

  private connectOrReplace(
    sourceKind: SourceConnectionKind,
    result: SourceAuthorizationResult,
    save: (credentialReference: string, capturedAt: string) => Promise<void>,
  ): Promise<void> {
    return this.serialize(() =>
      this.connectOrReplaceSerialized(sourceKind, result, save),
    );
  }

  private async connectOrReplaceSerialized(
    sourceKind: SourceConnectionKind,
    result: SourceAuthorizationResult,
    save: (credentialReference: string, capturedAt: string) => Promise<void>,
  ): Promise<void> {
    await this.ready;
    const kind = connectedSourceKind(sourceKind, result);
    const existing = (await this.database.listSources()).find(
      (source) =>
        source.kind === kind && source.accountId === result.account.id,
    );
    if (existing) {
      await this.replaceExisting(existing.id, sourceKind, result);
      return;
    }
    await this.connect(sourceKind, result, save);
  }

  connectLongbridge(result: LongbridgeAuthorizationResult) {
    return this.connectOrReplace("longbridge", result, (reference, capturedAt) =>
      this.database.connectLongbridge(result, reference, capturedAt));
  }

  async reconnectLongbridge(
    sourceId: string,
    result: LongbridgeAuthorizationResult,
  ): Promise<void> {
    await this.serialize(() =>
      this.replaceExisting(sourceId, "longbridge", result),
    );
  }

  connectPlugin(kind: import("@/server/asset-source-plugins/protocol").AssetSourcePluginId, result: import("@/server/asset-source-plugins/protocol").AssetSourcePluginAuthorization, sourceId?: string): Promise<void> {
    if (sourceId) return this.serialize(() => this.replaceExisting(sourceId, kind, result));
    return this.connectOrReplace(kind, result, async (reference, capturedAt) => {
      if (!this.database.connectPlugin) throw new Error("插件连接存储不可用");
      await this.database.connectPlugin(kind, result, reference, capturedAt);
    });
  }

  connectBinance(result: BinanceAuthorizationResult) {
    return this.connectOrReplace("binance", result, (reference, capturedAt) =>
      this.database.connectBinance(result, reference, capturedAt));
  }

  connectOkx(result: OkxAuthorizationResult) {
    return this.connectOrReplace("okx", result, (reference, capturedAt) =>
      this.database.connectOkx(result, reference, capturedAt));
  }

  connectBitget(result: BitgetAuthorizationResult) {
    return this.connectOrReplace("bitget", result, (reference, capturedAt) =>
      this.database.connectBitget(result, reference, capturedAt));
  }

  connectBit(result: BitAuthorizationResult) {
    return this.connectOrReplace("bit", result, (reference, capturedAt) =>
      this.database.connectBit(result, reference, capturedAt));
  }

  connectEvm(result: EvmWatchAuthorizationResult) {
    return this.connectOrReplace("evm", result, (reference, capturedAt) =>
      this.database.connectEvm(result, reference, capturedAt));
  }

  async reconnectEvm(
    sourceId: string,
    result: EvmWatchAuthorizationResult,
  ): Promise<void> {
    await this.serialize(() => this.replaceExisting(sourceId, "evm", result));
  }

}
