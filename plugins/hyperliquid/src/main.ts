import { RestClient } from "@siebly/hyperliquid-api";
import manifest from "../manifest.json";
import { HyperliquidSpotReader } from "./hyperliquid";
import { serveAssetSourcePlugin } from "../../sdk/stdio-server";
import type { AssetSourcePluginManifest } from "../../sdk/protocol";

serveAssetSourcePlugin(() => {
  // 只读：不提供私钥或签名器，只使用 /info 查询。
  const reader = new HyperliquidSpotReader(new RestClient({}, { timeout: 15_000 }));
  return {
    manifest: manifest as AssetSourcePluginManifest,
    read: async (request, context) => ({ snapshot: await reader.read(request.credentials, request.attemptedAt, context.signal) }),
    authorize: async (input, observedAt, context) => reader.authorize(input.address, observedAt, context.signal),
    revalidate: async (previous, observedAt, context) => reader.revalidate(previous.credentials, observedAt, context.signal),
  };
});
