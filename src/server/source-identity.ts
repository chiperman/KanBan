import { matchesSourceIdentity } from "@/domain/asset-sources";
import { isEvmWatchSourceKind } from "@/domain/asset-source-kinds";
import type { SecretStore, SourceConnection } from "@/server/ports";
import { AssetSourceOnboardingError } from "./asset-source-onboarding/types";

function reject(message: string): never {
  throw new AssetSourceOnboardingError("scope-changed", message);
}

export function assertNewSource(
  sources: readonly Pick<SourceConnection, "kind" | "accountId">[],
  kind: SourceConnection["kind"],
  accountId: string,
) {
  const peers = sources.filter(source => source.kind === kind);
  if (kind === "bit" && peers.length) {
    reject("BIT / Matrixport 仅提供手填 UID，无法核实是否为不同账户。为避免重复计入，暂不支持添加第二个账户。请在原账户设置中核对授权。");
  }
  const valid = (id: string) => {
    if (!id || id.trim() !== id) return false;
    if (kind === "binance" || kind === "okx" || kind === "bitget" || kind === "bit") {
      return id.startsWith(kind + ":") && /^[1-9][0-9]*$/.test(id.slice(kind.length + 1));
    }
    return true;
  };
  if (!valid(accountId)) reject("未获得可核对的账户标识，无法排除重复计入。请核对平台账户信息后再验证。");
  // Earlier Binance versions used 12 hex digits of the API key hash, sometimes all numeric.
  if (peers.some(peer => !valid(peer.accountId) || (kind === "binance" && /^binance:[0-9a-f]{12}$/.test(peer.accountId)))) {
    reject("已有来源的账户标识无法可靠核实，暂不能排除重复计入。请保留原数据，先核对平台 UID 与原来源绑定。");
  }
  if (peers.some(peer => peer.accountId === accountId)) {
    reject("此账户已添加。请在来源管理中打开原账户设置，恢复连接或重新授权。");
  }
}

function assertDisjointWallets(saved: string | null, incoming: string) {
  function addresses(raw: string | null): string[] {
    try {
      const values: unknown = raw && JSON.parse(raw).addresses;
      if (Array.isArray(values) && values.length && values.every(value =>
        typeof value === "string" && /^0x[0-9a-f]{40}$/i.test(value))) {
        return values.map(value => value.toLowerCase());
      }
    } catch { /* Never forward credential parser errors. */ }
    reject("无法核对同链钱包地址。请先在原账户设置中重新验证公开地址，避免重复计入。");
  }
  const existing = new Set(addresses(saved));
  if (addresses(incoming).some(address => existing.has(address))) {
    reject("该链的部分地址已添加。请移除重复的公开地址，或在原账户设置中恢复连接。");
  }
}

export async function checkPrivateBindings(
  sources: readonly SourceConnection[], kind: SourceConnection["kind"], credentials: string,
  secrets: SecretStore, sourceId?: string,
) {
  const peers = sources.filter(source => source.kind === kind);
  if (kind === "bit" && sourceId) {
    const original = peers.find(source => source.id === sourceId);
    const reference = original?.credentialReference;
    const saved = reference && await secrets.get(reference);
    if (saved) {
      try {
        const oldKey = JSON.parse(saved).apiKey;
        const nextKey = JSON.parse(credentials).apiKey;
        if (typeof oldKey === "string" && oldKey.trim() && oldKey === nextKey) return peers;
      } catch { /* Keep credential values out of errors. */ }
    }
    reject("BIT / Matrixport 无法核实新密钥与原账户的归属。只能使用原 Access Key 重新验证，原数据已保留。");
  }
  if (!sourceId && isEvmWatchSourceKind(kind)) {
    for (const peer of peers) {
      const saved = peer.credentialReference && await secrets.get(peer.credentialReference);
      assertDisjointWallets(saved, credentials);
    }
    return peers;
  }
}

// SQLite holds the write lock here. A newly added or rebound wallet has not been checked.
export function assertCheckedBindings(current: readonly SourceConnection[], checked?: readonly SourceConnection[]) {
  if (current.some(peer => !checked?.some(old => matchesSourceIdentity(old, peer) &&
      old.credentialReference === peer.credentialReference))) {
    reject("账户绑定已变化，请刷新并重新核对后再保存。");
  }
}
