import { useEffect } from "react";

import { unavailableSourceMessage } from "@/domain/asset-source-kinds";
import {
  pluginProviderDescription,
  type AssetSourcePluginDescription,
} from "@/domain/asset-source-plugin-description";
import {
  initialAssetSourceFields,
  type AssetSourceProviderDescription,
  type AssetSourceProviderId,
} from "@/domain/asset-source-providers";
import type { ExternalServiceConfigurationStatus } from "@/server/ports";
import {
  lockOnUnauthorizedResponse,
  OWNER_SESSION_EXPIRED_MESSAGE,
  readJsonResult,
} from "@/ui/owner-request-lock";
import type {
  FlowStep,
  Reauthorization,
  SourceFields,
} from "./shared";

export function useSourceProviderCatalog({
  reauthorization,
  setProviders,
  setFields,
  setError,
}: {
  reauthorization?: Reauthorization;
  setProviders(providers: AssetSourceProviderDescription[]): void;
  setFields(fields: SourceFields): void;
  setError(error: string): void;
}) {
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
    void fetch("/api/asset-sources/plugins", { cache: "no-store", signal })
      .then(async (response) => {
        if (lockOnUnauthorizedResponse(response)) throw new Error(OWNER_SESSION_EXPIRED_MESSAGE);
        const body = await readJsonResult<{
          providers: { id: AssetSourceProviderId; description: AssetSourcePluginDescription }[];
        }>(response);
        signal.throwIfAborted();
        if (!response.ok || !Array.isArray(body?.providers)) throw new Error("读取来源插件失败");
        return body.providers;
      })
      .then((installed) => {
        if (!active) return;
        const descriptions = installed.map((p) => pluginProviderDescription(p.id, p.description));
        setProviders(descriptions);
        const reauthorizingPlugin = descriptions.find((p) => p.id === reauthorization?.provider);
        if (reauthorizingPlugin) setFields(initialAssetSourceFields(reauthorizingPlugin));
        if (reauthorization && !reauthorizingPlugin)
          setError(`${unavailableSourceMessage(reauthorization.provider)}。请在恢复后重新打开接入页面。`);
      })
      .catch((caught) => {
        if (active) setError(
          caught instanceof Error && caught.message === OWNER_SESSION_EXPIRED_MESSAGE
            ? OWNER_SESSION_EXPIRED_MESSAGE
            : "读取来源插件失败，请刷新页面重试。",
        );
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [reauthorization, setProviders, setFields, setError]);
}

export function useEvmServiceConfiguration(
  isEvm: boolean,
  step: FlowStep,
  setEvmServiceStatus: (status: ExternalServiceConfigurationStatus | null) => void,
) {
  useEffect(() => {
    if (!isEvm || step !== "configure") return;
    let active = true;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
    void fetch("/api/external-services", { cache: "no-store", signal })
      .then(async (response) => {
        if (lockOnUnauthorizedResponse(response) || !response.ok) return null;
        const body = await readJsonResult<ExternalServiceConfigurationStatus>(response);
        signal.throwIfAborted();
        return body;
      })
      .then((result) => {
        if (active) setEvmServiceStatus(result);
      })
      .catch(() => {
        if (active) setEvmServiceStatus(null);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [isEvm, step, setEvmServiceStatus]);
}
