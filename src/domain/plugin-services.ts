import type { EvmChain } from "./asset-source-providers";

export const PLUGIN_SERVICES = {
  coinGecko: { pluginId: "plugin:coingecko", title: "CoinGecko", field: "Demo API 密钥" },
  ethereumRpc: { pluginId: "evm-watch-ethereum", title: "Ethereum 观察钱包", field: "Ethereum RPC 地址" },
  bscRpc: { pluginId: "evm-watch-bsc", title: "BNB Smart Chain 观察钱包", field: "BNB Smart Chain RPC 地址" },
} as const;

export type PluginService = keyof typeof PLUGIN_SERVICES;

export const CHAIN_RPC = {
  ethereum: "ethereumRpc",
  bsc: "bscRpc",
} as const satisfies Record<EvmChain, PluginService>;

export function isPluginService(value: unknown): value is PluginService {
  return typeof value === "string" && Object.hasOwn(PLUGIN_SERVICES, value);
}

export function serviceForPlugin(id: string) {
  return (Object.keys(PLUGIN_SERVICES) as PluginService[]).find(key => PLUGIN_SERVICES[key].pluginId === id);
}
