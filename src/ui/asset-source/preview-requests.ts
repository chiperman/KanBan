import type { LongbridgeConnectionMode } from "@/server/asset-sources/longbridge-connection";

import {
  assetSourceAuthorizationBody,
  assetSourceProvider,
  type AssetSourceProviderDescription,
} from "@/domain/asset-source-providers";
import {
  lockOnUnauthorizedResponse,
  OWNER_SESSION_EXPIRED_MESSAGE,
  readJsonResult,
} from "@/ui/owner-request-lock";

import { type EvmChain, type Preview, type ProviderSelectionId, type SourceFields } from "./shared";

const PREVIEW_TIMEOUT_MS = 30_000;

async function requestPreview<T>(
  endpoint: string,
  body: unknown,
  fallback: string,
): Promise<T> {
  const timeout = AbortSignal.timeout(PREVIEW_TIMEOUT_MS);
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: timeout,
    });
    const expired = lockOnUnauthorizedResponse(response);
    const result = await readJsonResult<T & { id?: string; error?: string }>(response);
    if (expired) throw new Error(OWNER_SESSION_EXPIRED_MESSAGE);
    if (!response.ok || !result?.id) throw new Error(result?.error ?? fallback);
    return result;
  } catch (caught) {
    if (timeout.aborted && caught instanceof Error && caught.name === "TimeoutError") {
      throw new Error("来源验证超时，请重试。");
    }
    throw caught;
  }
}

export async function requestSinglePreview({
  endpoint,
  provider,
  providerId,
  longbridgeMode,
  fields,
}: {
  endpoint: string;
  provider: AssetSourceProviderDescription;
  providerId: ProviderSelectionId | "";
  longbridgeMode: LongbridgeConnectionMode;
  fields: SourceFields;
}) {
  return requestPreview<Preview>(
    endpoint,
    providerId === "longbridge"
      ? { mode: longbridgeMode }
      : assetSourceAuthorizationBody(provider, fields),
    provider.validationError,
  );
}

export function requestEvmPreviews(
  chains: EvmChain[],
  addresses: string[],
  previewUrl: string | null,
) {
  return Promise.allSettled(
    chains.map(async (chain) => {
      return requestPreview<Preview>(
        previewUrl ?? "/api/asset-sources/evm/preview",
        { chain, addresses },
        "EVM 公开地址验证失败",
      );
    }),
  );
}

export function previewDeleteUrl(current: Preview, previewUrl: string | null): string {
  const description = assetSourceProvider(current.provider);
  return previewUrl === null
    ? `/api/asset-sources/${description.route}/preview?id=${encodeURIComponent(current.id)}&provider=${current.provider}`
    : `${previewUrl}?id=${encodeURIComponent(current.id)}`;
}
