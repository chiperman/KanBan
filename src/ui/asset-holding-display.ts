import { assetSourceDisplayName, type AssetSourceDisplayIdentity } from "@/domain/asset-source-display-name";
import type { AssetHolding } from "@/server/ports";

const HOLDING_PRODUCT_LABELS: Record<string, string> = {
  spot: "现货",
  funding: "资金",
  "simple-earn-flexible": "活期 Earn",
  "simple-earn-locked": "定期 Earn",
  "dual-investment": "双币投资",
  "discount-buy": "折价买币",
  bfusd: "BFUSD",
  rwusd: "RWUSD",
  "eth-staking": "ETH 质押",
  "sol-staking": "SOL 质押",
  "onchain-yields": "链上收益",
  "onchain-yields-locked": "链上收益（定期）",
  "onchain-earn": "链上 Earn",
  "onchain-elite": "On-chain Elite",
  sharkfin: "SharkFin",
  savings: "Savings",
  "soft-staking": "软质押",
  wallet: "Wallet",
  "fixed-income": "Fixed Income",
  "balance-plus": "Balance+",
  dcp: "DCP",
  "lido-withdrawal-request": "Lido 提现申请",
  "lista-slisbnb-withdrawal-request": "Lista slisBNB 提现申请",
};

export function assetHoldingKeys(sourceId: string, holdings: readonly AssetHolding[]) {
  const counts = new Map<string, number>();
  const keys = new Map<AssetHolding, string>();
  for (const holding of holdings) {
    const id = JSON.stringify([
      sourceId, holding.sourceAccount, holding.sourceProduct, holding.providerPositionId,
      holding.economicAssetKey, holding.sourceAsset, holding.symbol, holding.currency, holding.assetClass,
    ]);
    // 缺少独立仓位标识时按快照原序区分同名记录，展示排序和筛选不改变行身份。
    const index = counts.get(id) ?? 0;
    counts.set(id, index + 1);
    keys.set(holding, `${id}:${index}`);
  }
  return keys;
}

export function assetHoldingDisplayName(holding: AssetHolding): string {
  const name = holding.name.replace(/\s+[·・]\s+/g, "，");
  if (
    holding.sourceProduct === "dcp" &&
    holding.providerPositionId !== undefined &&
    holding.providerPositionId !== "aggregate"
  ) {
    return name;
  }
  const productLabel = holding.sourceProduct
    ? HOLDING_PRODUCT_LABELS[holding.sourceProduct]
    : undefined;
  if (
    productLabel &&
    (holding.sourceProduct === "lido-withdrawal-request" ||
      holding.sourceProduct === "lista-slisbnb-withdrawal-request") &&
    holding.providerPositionId !== undefined &&
    holding.providerPositionId !== "aggregate"
  ) {
    return `${productLabel} #${holding.providerPositionId}`;
  }
  return productLabel ? `${holding.symbol}（${productLabel}）` : name;
}

export function createHoldingSearch(query: string) {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  return (holding: AssetHolding | null, source: AssetSourceDisplayIdentity) => {
    const name = assetSourceDisplayName(source);
    const details = holding ? [
      assetHoldingDisplayName(holding), holding.name, holding.symbol,
      holding.sourceAsset, holding.sourceAccount, holding.sourceProduct,
    ] : ["手工余额"];
    const text = [
      name, name.replace(/\s+/g, ""), source.label, ...details,
    ].join(" ").toLowerCase();
    return terms.every(term => text.includes(term));
  };
}
