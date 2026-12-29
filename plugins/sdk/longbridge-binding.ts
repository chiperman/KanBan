import { createHash } from "node:crypto";
import {
  isLegacyKeychainReference, isLongbridgeAccountIdentity, parseStoredConnection, sameAccount,
  type LongbridgeAccountIdentity, type LongbridgeConnectionSource,
} from "./longbridge-connection";

// 仅供插件和服务端使用，浏览器端的连接类型与解析器不引入 node:crypto。
export function stableId(account: LongbridgeAccountIdentity): string {
  if (!isLongbridgeAccountIdentity(account)) throw new Error("长桥账户身份无效");
  return `longbridge:${createHash("sha256").update(`${account.accountChannel}:${account.memberId}`).digest("hex").slice(0, 16)}`;
}

export function originalAccount(source: LongbridgeConnectionSource, pinned: LongbridgeAccountIdentity | null) {
  if (source.bindingInvalid || source.kind !== "longbridge") throw new Error("长桥来源身份记录冲突，请先核对原来源");
  const stored = parseStoredConnection(source.credentialReference);
  if (stored) {
    if (stored.accountId !== source.accountId) throw new Error("长桥账户绑定已改变，请重新连接原账户");
    if (pinned) sameAccount(stored.account, pinned);
    return stored.account;
  }
  if (isLegacyKeychainReference(source.credentialReference) && isLongbridgeAccountIdentity(pinned)) return pinned;
  if (source.credentialReference === null && source.lifecycle === "disconnected" && /^longbridge:[0-9a-f]{16}$/.test(source.accountId)) {
    if (pinned && stableId(pinned) !== source.accountId) throw new Error("长桥来源历史身份与原账户编号不一致");
    return pinned;
  }
  throw new Error("无法核对长桥原账户，请先处理旧长桥来源，避免资产重复计入");
}

export function verifyReconnect(source: LongbridgeConnectionSource, pinned: LongbridgeAccountIdentity | null, account: LongbridgeAccountIdentity) {
  const original = originalAccount(source, pinned);
  if (original) sameAccount(original, account);
  if (source.credentialReference === null && stableId(account) !== source.accountId) {
    throw new Error("长桥账户编号不一致，请使用原账户重新连接");
  }
}

export function verifyNewAccount(sources: LongbridgeConnectionSource[], account: LongbridgeAccountIdentity,
  lookup: (source: LongbridgeConnectionSource) => LongbridgeAccountIdentity | null) {
  const id = stableId(account);
  for (const source of sources) {
    if (source.kind !== "longbridge") continue;
    if (source.accountId === id) throw new Error("请从原长桥来源重新连接此账户");
    if (source.lifecycle === "disconnected" && source.historyOnly) continue;
    const original = originalAccount(source, lookup(source));
    if (original?.memberId === account.memberId && original.accountChannel === account.accountChannel) {
      throw new Error("请从原长桥来源重新连接此账户");
    }
  }
  return id;
}
