import { isEvmWatchSourceKind } from "@/domain/asset-source-kinds";
import type { AvailablePluginStatus, PluginChannel, PluginReview } from "@/domain/plugin-management";

export function pluginChannelLabel(channel: PluginChannel): string {
  if (channel === "bundled") return "官方集成";
  if (channel === "community") return "社区收录";
  if (channel === "local") return "本地导入";
  return "外部插件";
}

export function pluginCategoryLabel(plugin: AvailablePluginStatus): string {
  if (plugin.channel !== "bundled") return pluginChannelLabel(plugin.channel);
  if (isEvmWatchSourceKind(plugin.id)) return "观察钱包";
  if (plugin.id === "plugin:coingecko") return "行情服务";
  if (plugin.id === "plugin:tzzb") return "MCP 服务";
  if (plugin.id === "longbridge") return "证券账户";
  if (["binance", "bit", "bitget", "okx"].includes(plugin.id)) return "交易所";
  return pluginChannelLabel(plugin.channel);
}

export function pluginReviewLabel(review: PluginReview): string {
  if (review === "official") return "官方维护";
  if (review === "listed") return "已收录";
  return "未审核";
}

const capabilityLabels: Record<string, string> = {
  "assets.read": "资产读取",
  "authorization.preview": "授权预览",
  "authorization.revalidate": "授权校验",
  "extension.call": "扩展能力",
};

export function pluginCapabilityLabel(capability: string): string {
  return capabilityLabels[capability] ?? capability;
}

export function pluginCapabilityDetail(capability: string): string {
  const label = pluginCapabilityLabel(capability);
  return label === capability ? capability : `${label}（${capability}）`;
}
