import { checkPrivateBindings, assertNewSource } from "./source-identity";
import { randomUUID } from "node:crypto";
import { isRefreshableAssetSource } from "@/domain/asset-sources";
import { normalizeAssetSourceDisplayName } from "@/domain/asset-source-display-name";
import { isLongbridgeExternalReference, requireLongbridgeCli, type LongbridgeAccountIdentity } from "@/server/asset-sources/longbridge-connection";
import { SystemClock } from "@/server/clock";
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
import type { SourceConnection, AssetFullRefreshState, AssetSourceConnections, AssetSourceDeletionResult, AssetSourceLifecycle, BinanceAuthorizationResult, BitAuthorizationResult, BitgetAuthorizationResult, Clock, EvmWatchAuthorizationResult, LongbridgeAuthorizationResult, ManualAssetClass, OkxAuthorizationResult, SecretStore } from "@/server/ports";

export class DatabaseAssetSourceLifecycle implements AssetSourceLifecycle {
  constructor(
    private readonly database: AssetCardDatabase & AssetSourceDatabase & AssetSourceExternalCleanupDatabase,
    private readonly secrets: SecretStore,
    private readonly removeLongbridgeArchive?: (account: LongbridgeAccountIdentity, cleanupId: string) => Promise<void>,
  ) {}

  setHidden(sourceId: string, hidden: boolean): Promise<void> {
    return this.database.setAssetCardHidden(sourceId, hidden);
  }

  async setAccountPortfolio(sourceId: string, value: import("@/domain/account-portfolio").AccountPortfolio): Promise<void> {
    await this.database.setAccountPortfolio(sourceId, value);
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
    status: "included" | "ignored",
  ): Promise<void> {
    await this.database.changeEvmTokenPreference(sourceId, assetKeys, status);
  }

  async disconnect(sourceId: string): Promise<void> {
    await this.database.disconnectAssetSource(sourceId);
  }

  async restore(sourceId: string): Promise<void> {
    const source = (await this.database.listSourceConnections()).find(
      (item) => item.id === sourceId,
    );
    if (!source) throw new Error("资产来源不存在");
    if (source.lifecycle !== "disconnected") {
      throw new Error(source.kind === "manual" ? "手工账户仍处于启用状态，无需恢复" : "资产来源仍处于连接状态，无需恢复");
    }
    if (source.kind === "manual") {
      await this.database.restoreAssetSource(sourceId, null);
      return;
    }
    const reference = source.credentialReference;
    if (source.kind === "longbridge" && reference && isLongbridgeExternalReference(reference)) {
      requireLongbridgeCli(reference, source.accountId);
    } else if (reference === null || (await this.secrets.get(reference)) === null) {
      throw new Error(
        "原连接凭证已不存在，请在账户设置中重新授权原账户或重新输入原公开地址。历史数据仍保留。",
      );
    }
    await this.database.restoreAssetSource(sourceId, reference);
  }

  private async cleanExternalResources(cleanup: AssetSourceExternalCleanup): Promise<void> {
    if (cleanup.credentialReference !== null && !isLongbridgeExternalReference(cleanup.credentialReference) && !(await this.database.listSourceConnections()).some(
      source => source.credentialReference === cleanup.credentialReference,
    )) {
      await this.secrets.remove(cleanup.credentialReference);
    }
    if (cleanup.longbridgeAccount !== null) {
      if (!this.removeLongbridgeArchive) throw new Error("长桥归档清理服务不可用");
      await this.removeLongbridgeArchive(cleanup.longbridgeAccount, cleanup.id);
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
    await this.database.deleteAssetSourceData(sourceId);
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
    return !(await this.database.listSourceConnections()).some(isRefreshableAssetSource);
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
    const usesExternalReference = sourceKind === "longbridge";
    if (usesExternalReference) requireLongbridgeCli(result.credentials, result.account.id);
    const credentialReference = usesExternalReference
      ? result.credentials
      : await this.secrets.stage(result.credentials);
    let isFirstAutomaticSource: boolean;
    try {
      isFirstAutomaticSource = await this.hasNoAutomaticSources();
      await save(credentialReference, capturedAt);
    } catch (error) {
      if (usesExternalReference) throw error;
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
    if (!usesExternalReference) {
      try {
        await this.secrets.commit(credentialReference);
      } catch (error) {
        try {
          const cleanup = await this.database.rollbackAssetSourceConnection(credentialReference);
          await this.secrets.remove(credentialReference);
          if (cleanup && !cleanup.longbridgeAccount) await this.database.completeAssetSourceCleanup(cleanup.id);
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
    const checked = sourceKind === "bit"
      ? await checkPrivateBindings(await this.database.listSourceConnections(), sourceKind, result.credentials, this.secrets, sourceId)
      : undefined;
    const isFirstAutomaticSource = await this.hasNoAutomaticSources();
    const capturedAt = this.clock.now().toISOString();
    const usesExternalReference = sourceKind === "longbridge";
    if (usesExternalReference) requireLongbridgeCli(result.credentials, result.account.id);
    const credentialReference = usesExternalReference
      ? result.credentials
      : await this.secrets.stage(result.credentials);
    if (!usesExternalReference) {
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
        checked,
      );
    } catch (error) {
      if (!usesExternalReference) {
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

  private saveAuthorization(
    sourceKind: SourceConnectionKind,
    result: SourceAuthorizationResult,
    save: (credentialReference: string, capturedAt: string, checked?: SourceConnection[]) => Promise<void>,
    sourceId?: string,
  ): Promise<void> {
    return this.serialize(async () => {
      if (sourceId) return this.replaceExisting(sourceId, sourceKind, result);
      await this.ready;
      const kind = connectedSourceKind(sourceKind, result);
      const sources = await this.database.listSourceConnections();
      assertNewSource(sources, kind, result.account.id);
      const checked = await checkPrivateBindings(sources, kind, result.credentials, this.secrets);
      await this.connect(sourceKind, result, (ref, at) => save(ref, at, checked));
    });
  }

  connectLongbridge(result: LongbridgeAuthorizationResult) {
    return this.saveAuthorization("longbridge", result, (reference, capturedAt) =>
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
    return this.saveAuthorization(kind, result, async (reference, capturedAt, checked) => {
      if (!this.database.connectPlugin) throw new Error("插件连接存储不可用");
      await this.database.connectPlugin(kind, result, reference, capturedAt, checked);
    }, sourceId);
  }

  connectBinance(result: BinanceAuthorizationResult, sourceId?: string) {
    return this.saveAuthorization("binance", result, (reference, capturedAt) =>
      this.database.connectBinance(result, reference, capturedAt), sourceId);
  }

  connectOkx(result: OkxAuthorizationResult, sourceId?: string) {
    return this.saveAuthorization("okx", result, (reference, capturedAt) =>
      this.database.connectOkx(result, reference, capturedAt), sourceId);
  }

  connectBitget(result: BitgetAuthorizationResult, sourceId?: string) {
    return this.saveAuthorization("bitget", result, (reference, capturedAt) =>
      this.database.connectBitget(result, reference, capturedAt), sourceId);
  }

  connectBit(result: BitAuthorizationResult, sourceId?: string) {
    return this.saveAuthorization("bit", result, (reference, capturedAt) =>
      this.database.connectBit(result, reference, capturedAt), sourceId);
  }

  connectEvm(result: EvmWatchAuthorizationResult) {
    return this.saveAuthorization("evm", result, (reference, capturedAt, checked) =>
      this.database.connectEvm(result, reference, capturedAt, checked));
  }

  async reconnectEvm(
    sourceId: string,
    result: EvmWatchAuthorizationResult,
  ): Promise<void> {
    await this.serialize(() => this.replaceExisting(sourceId, "evm", result));
  }

}
