import { CHAIN_RPC, type PluginService } from "@/domain/plugin-services";
import { isIsoInstant, isRecord } from "@/shared/guards";
import { normalizeServiceValue, type ExternalServiceVerifier } from "@/server/plugin-service-configuration";
import type {
  EvmChain,
  ExternalServiceConfiguration,
  ExternalServiceConfigurationInput,
  ExternalServiceConfigurationStatus,
  SecretStore,
} from "@/server/ports";
import {
  atomicWritePrivateFile,
  readPrivateFile,
} from "@/server/local-data-permissions";

const referenceFields = {
  coinGecko: "coinGeckoDemoApiKeyReference",
  ethereumRpc: "ethereumRpcUrlReference",
  bscRpc: "bscRpcUrlReference",
} as const satisfies Record<PluginService, string>;

type VerificationTimes = Record<PluginService, string | null>;

interface StoredExternalServiceConfiguration {
  version: 1;
  coinGeckoDemoApiKeyReference: string | null;
  ethereumRpcUrlReference: string | null;
  bscRpcUrlReference: string | null;
  verifiedAt: VerificationTimes;
  pendingSecretReferences: string[];
}


function empty(): StoredExternalServiceConfiguration {
  return {
    version: 1,
    coinGeckoDemoApiKeyReference: null,
    ethereumRpcUrlReference: null,
    bscRpcUrlReference: null,
    verifiedAt: { coinGecko: null, ethereumRpc: null, bscRpc: null },
    pendingSecretReferences: [],
  };
}

function uniqueReferences(references: string[]): string[] {
  return [...new Set(references)];
}

function activeReferences(configuration: StoredExternalServiceConfiguration) {
  return new Set(Object.values(referenceFields).map(field => configuration[field]));
}

function verificationTimes(value: unknown): VerificationTimes {
  // 同一次批量验证留下的时间适用于当时的每一项，后续只更新本次验证的项。
  if (value === null || isIsoInstant(value)) {
    return { coinGecko: value, ethereumRpc: value, bscRpc: value };
  }
  const valid = (time: unknown): time is string | null => time === null || isIsoInstant(time);
  if (!isRecord(value) || !valid(value.coinGecko) || !valid(value.ethereumRpc) || !valid(value.bscRpc)) {
    throw new Error("外部服务配置验证时间无效");
  }
  return { coinGecko: value.coinGecko, ethereumRpc: value.ethereumRpc, bscRpc: value.bscRpc };
}

function status(stored: StoredExternalServiceConfiguration): ExternalServiceConfigurationStatus {
  function connection(service: PluginService) {
    const configured = stored[referenceFields[service]] !== null;
    return { configured, verifiedAt: configured ? stored.verifiedAt[service] : null };
  }
  return { coinGecko: connection("coinGecko"), ethereumRpc: connection("ethereumRpc"), bscRpc: connection("bscRpc") };
}

function isMissingFile(error: unknown): boolean {
  return typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT";
}

/**
 * 独立于资产来源的本机服务连接配置。
 * 元数据文件只保存 SecretStore 引用，明文只在本次验证请求内存在。
 */
export class FileExternalServiceConfiguration
  implements ExternalServiceConfiguration
{
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly filePath: string,
    private readonly secrets: SecretStore,
    private readonly verifier: ExternalServiceVerifier,
    private readonly now: () => Date = () => new Date(),
  ) {}

  private async load(): Promise<StoredExternalServiceConfiguration> {
    try {
      const value: unknown = JSON.parse(await readPrivateFile(this.filePath));
      if (
        typeof value !== "object" ||
        value === null ||
        Array.isArray(value) ||
        (value as { version?: unknown }).version !== 1
      ) {
        throw new Error("外部服务配置文件格式无效");
      }
      const record = value as Partial<StoredExternalServiceConfiguration>;
      const reference = (
        candidate: unknown,
        label: string,
      ): string | null => {
        if (candidate === null) return null;
        if (typeof candidate === "string" && candidate) return candidate;
        throw new Error(`外部服务配置 ${label} 无效`);
      };
      if (
        record.pendingSecretReferences !== undefined &&
        (!Array.isArray(record.pendingSecretReferences) ||
          !record.pendingSecretReferences.every(
            (reference): reference is string =>
              typeof reference === "string" && reference.length > 0,
          ))
      ) {
        throw new Error("外部服务配置待清理凭证无效");
      }
      return {
        version: 1,
        coinGeckoDemoApiKeyReference: reference(
          record.coinGeckoDemoApiKeyReference,
          "CoinGecko",
        ),
        ethereumRpcUrlReference: reference(
          record.ethereumRpcUrlReference,
          "Ethereum RPC",
        ),
        bscRpcUrlReference: reference(
          record.bscRpcUrlReference,
          "BSC RPC",
        ),
        verifiedAt: verificationTimes(record.verifiedAt),
        pendingSecretReferences: record.pendingSecretReferences ?? [],
      };
    } catch (error) {
      if (isMissingFile(error)) return empty();
      throw error;
    }
  }

  private async write(
    value: StoredExternalServiceConfiguration,
  ): Promise<void> {
    await atomicWritePrivateFile(this.filePath, JSON.stringify(value));
  }

  private async secret(
    reference: string | null,
    label: string,
  ): Promise<string | null> {
    if (reference === null) return null;
    const value = await this.secrets.get(reference);
    if (value === null) {
      throw new Error(`${label} 配置已损坏，请在插件市场中重新配置`);
    }
    return value;
  }

  private serialize<T>(
    operation: () => Promise<T>,
  ): Promise<T> {
    const run = this.queue.then(operation);
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  status(): Promise<ExternalServiceConfigurationStatus> {
    return this.serialize(async () => status(await this.retryPending(await this.load())));
  }

  coinGeckoDemoApiKey(): Promise<string | null> {
    return this.serialize(async () => {
      const value = await this.retryPending(await this.load());
      return this.secret(value.coinGeckoDemoApiKeyReference, "CoinGecko");
    });
  }

  rpcUrl(chain: EvmChain): Promise<string | null> {
    return this.serialize(async () => {
      const value = await this.retryPending(await this.load());
      return this.secret(value[referenceFields[CHAIN_RPC[chain]]], chain === "ethereum" ? "Ethereum RPC" : "BSC RPC");
    });
  }

  async verifyAndSaveService(input: ExternalServiceConfigurationInput) {
    const { service } = input;
    const value = normalizeServiceValue(input);
    // 网络验证不占用存储队列。提交时重新读取最新引用，避免不同插件相互覆盖。
    await this.verifier({ service, value });
    return this.serialize(async () => {
      const current = await this.retryPending(await this.load());
      const field = referenceFields[service];
      const previous = current[field];
      const reference = await this.secrets.put(value);
      const next: StoredExternalServiceConfiguration = {
        ...current,
        [field]: reference,
        verifiedAt: { ...current.verifiedAt, [service]: this.now().toISOString() },
        pendingSecretReferences: previous
          ? uniqueReferences([...current.pendingSecretReferences, previous])
          : current.pendingSecretReferences,
      };
      try {
        await this.write(next);
      } catch (error) {
        try {
          await this.secrets.remove(reference);
        } catch {
          await this.write({
            ...current,
            pendingSecretReferences: uniqueReferences([...current.pendingSecretReferences, reference]),
          });
        }
        throw error;
      }
      // 先持久化替换结果与待清理引用。删除失败不影响已验证的新凭证。
      await this.retryPending(next);
      return status(next)[service];
    });
  }

  private async retryPending(
    configuration: StoredExternalServiceConfiguration,
  ): Promise<StoredExternalServiceConfiguration> {
    if (configuration.pendingSecretReferences.length === 0) return configuration;
    const active = activeReferences(configuration);
    const pending = configuration.pendingSecretReferences.filter(
      (reference) => !active.has(reference),
    );
    const failed: string[] = [];
    for (const reference of pending) {
      try {
        await this.secrets.remove(reference);
      } catch {
        failed.push(reference);
      }
    }
    if (
      failed.length === configuration.pendingSecretReferences.length &&
      pending.length === configuration.pendingSecretReferences.length
    ) {
      return configuration;
    }
    const next = { ...configuration, pendingSecretReferences: failed };
    await this.write(next);
    return next;
  }
}
