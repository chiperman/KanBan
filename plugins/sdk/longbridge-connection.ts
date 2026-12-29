import type { AssetSourceSummary } from "@/domain/asset-sources";

export interface LongbridgeAccountIdentity {
  memberId: string;
  accountChannel: string;
}

export function isLongbridgeAccountIdentity(value: unknown): value is LongbridgeAccountIdentity {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const account = value as Partial<LongbridgeAccountIdentity>;
  return typeof account.memberId === "string" && /^\d+$/.test(account.memberId) &&
    typeof account.accountChannel === "string" && /^[\w-]+$/.test(account.accountChannel);
}

export type LongbridgeConnectionMode = "cli";
export interface LongbridgeTransportStatus { transport: "cli"; at: string }
export type LongbridgeConnectionSource = Pick<AssetSourceSummary, "id" | "kind" | "accountId" | "credentialReference" | "lifecycle"> & {
  historyOnly?: boolean;
  bindingInvalid?: boolean;
};
export interface LongbridgeConnectionState {
  sources: LongbridgeConnectionSource[];
  accounts: Record<string, LongbridgeAccountIdentity>;
  transports: Record<string, LongbridgeTransportStatus>;
}

export interface LongbridgeConnection {
  version: 1;
  mode: LongbridgeConnectionMode;
  account: LongbridgeAccountIdentity;
  accountId: string;
}

type StoredConnection = Omit<LongbridgeConnection, "mode"> & { mode: "cli" | "both" | "sdk" };
const prefix = "longbridge-connection:";

export function connectionReference(connection: LongbridgeConnection): string {
  const { version, mode, account, accountId } = connection;
  if (version !== 1 || mode !== "cli" || !isLongbridgeAccountIdentity(account) ||
      typeof accountId !== "string" || !accountId.trim()) throw new Error("长桥连接配置无效");
  const { memberId, accountChannel } = account;
  const value = { version, mode, account: { memberId, accountChannel }, accountId };
  return prefix + Buffer.from(JSON.stringify(value)).toString("base64url");
}

export function isLegacyKeychainReference(reference: unknown): reference is string {
  return typeof reference === "string" && /^macos-keychain:\S+$/.test(reference);
}

/** 仅用于识别历史绑定和重连原账户。读取数据必须使用 parseConnection。 */
export function parseStoredConnection(reference: string | null): StoredConnection | null {
  if (!reference?.startsWith(prefix)) return null;
  try {
    const encoded = reference.slice(prefix.length);
    const bytes = Buffer.from(encoded, "base64url");
    if (bytes.toString("base64url") !== encoded) return null;
    const { version, mode, accountId, account, sdkReference } = JSON.parse(bytes.toString());
    if (version !== 1 || (mode !== "cli" && mode !== "both" && mode !== "sdk") ||
        typeof accountId !== "string" || !accountId.trim() || !isLongbridgeAccountIdentity(account) ||
        (mode !== "cli" && !isLegacyKeychainReference(sdkReference))) return null;
    const { memberId, accountChannel } = account;
    return { version, mode, account: { memberId, accountChannel }, accountId };
  } catch { return null; }
}

export function parseConnection(reference: string | null): LongbridgeConnection | null {
  const stored = parseStoredConnection(reference);
  return stored && stored.mode !== "sdk" ? { ...stored, mode: "cli" } : null;
}

export function requireSourceConnection(source: LongbridgeConnectionSource, reference = source.credentialReference): LongbridgeConnection {
  const connection = parseConnection(reference);
  if (source.bindingInvalid || source.credentialReference !== reference || (connection && connection.accountId !== source.accountId)) {
    throw new Error("长桥来源凭证绑定已改变，请使用 CLI 重新连接原账户");
  }
  if (!connection || source.kind !== "longbridge" || source.lifecycle === "disconnected") {
    throw new Error("长桥来源凭证绑定不可用，请使用 CLI 重新连接原账户");
  }
  return connection;
}

export function isLongbridgeExternalReference(reference: string): boolean {
  return isLegacyKeychainReference(reference) || parseStoredConnection(reference) !== null;
}

export function parseConnectionInput(body: unknown) {
  const value = body as { mode?: unknown; sourceId?: unknown } | null;
  // 重连来源只由原卡路由注入，新增请求不能指定替换目标。
  return value?.mode === "cli" && value.sourceId === undefined
    ? { provider: "longbridge" as const, connectionMode: "cli" as const }
    : null;
}

export function sameAccount(expected: LongbridgeAccountIdentity, actual: LongbridgeAccountIdentity): void {
  if (!isLongbridgeAccountIdentity(expected) || !isLongbridgeAccountIdentity(actual) ||
      expected.memberId !== actual.memberId || expected.accountChannel !== actual.accountChannel) {
    throw new Error("长桥连接的账户不一致，请连接此来源的原账户");
  }
}
