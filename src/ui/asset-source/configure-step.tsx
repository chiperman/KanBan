import { VibeCheckbox } from "@/ui/vibe/vibe-choice-control";
import type { LongbridgeConnectionMode } from "@/server/asset-sources/longbridge-connection";
import { LongbridgeConnectionSettings } from "@/ui/longbridge-connection-settings";

import {
  type AssetSourceFieldId,
  type AssetSourceProviderDescription,
  type AssetSourceProviderId,
} from "@/domain/asset-source-providers";
import { PLUGIN_SERVICES, type PluginService } from "@/domain/plugin-services";
import { PluginServiceButton, type useServiceStatus } from "@/ui/plugin-marketplace/service-settings";
import { VibeButton } from "@/ui/vibe/vibe-button";
import { VibeField, VibeSelectField, VibeTextAreaField } from "@/ui/vibe/vibe-field";
import { VibeNotice } from "@/ui/vibe/vibe-notice";

import {
  EVM_CHAINS,
  EVM_WATCH_WALLET,
  type EvmChain,
  type ProviderSelectionId,
  type Reauthorization,
  type SelectedProvider,
  type SourceFields,
} from "./shared";


export function SourceConfigureStep({
  providerId,
  isEvm,
  pending,
  reauthorization,
  longbridgeMode,
  setLongbridgeMode,
  setLongbridgeReady,
  startOAuth,
  manualLabel,
  setManualLabel,
  services,
  missingNodes,
  selectedProvider,
  updateField,
  fields,
  isReauthorizing,
  providers,
  descriptionFor,
  evmChains,
  setEvmChains,
  leaveFlow,
  ready,
  start,
  startLabel,
}: {
  providerId: ProviderSelectionId | "";
  isEvm: boolean;
  pending: boolean;
  reauthorization?: Reauthorization;
  longbridgeMode: LongbridgeConnectionMode;
  setLongbridgeMode(mode: LongbridgeConnectionMode): void;
  setLongbridgeReady(ready: boolean): void;
  startOAuth(): Promise<void>;
  manualLabel: string;
  setManualLabel(label: string): void;
  services: ReturnType<typeof useServiceStatus>;
  missingNodes: PluginService[];
  selectedProvider: SelectedProvider;
  updateField(id: AssetSourceFieldId, value: string): void;
  fields: SourceFields;
  isReauthorizing: boolean;
  providers: AssetSourceProviderDescription[];
  descriptionFor(id: AssetSourceProviderId): AssetSourceProviderDescription;
  evmChains: EvmChain[];
  setEvmChains(chains: EvmChain[]): void;
  leaveFlow(): void;
  ready: boolean;
  start(): Promise<void>;
  startLabel: string;
}) {
  return (
    <div className="asset-source-flow__panel">
      {providerId !== "manual" ? (
        <p>
          {providerId === "longbridge"
            ? "仅申请读取账户和持仓的权限。"
            : isEvm
              ? EVM_WATCH_WALLET.fieldHelp
              : providerId === "bit"
                ? "仅用于读取资产，不会交易或转移资金。"
                : "请使用只读 API 凭证。"}
        </p>
      ) : null}
      {providerId === "longbridge" ? (
        <LongbridgeConnectionSettings
          sourceId={reauthorization?.sourceId}
          mode={longbridgeMode}
          onMode={setLongbridgeMode}
          onReady={setLongbridgeReady}
          onAuthorizeSdk={() => void startOAuth()}
          pending={pending}
        />
      ) : providerId === "manual" ? (
        <VibeField
          autoComplete="off"
          autoFocus
          disabled={pending}
          fieldId="manual-asset-label"
          label="账户名称"
          maxLength={40}
          onChange={(event) => setManualLabel(event.currentTarget.value)}
          placeholder="例如 A 股账户"
          value={manualLabel}
        />
      ) : (
        <div className="source-credential-fields">
          {selectedProvider.fields.map((field) =>
            field.control === "select" ? (
              <VibeSelectField
                disabled={pending}
                fieldId={`asset-source-${field.id}`}
                key={field.id}
                label={field.label}
                onValueChange={(value) => updateField(field.id, value)}
                options={field.options ?? []}
                value={fields[field.id] ?? ""}
              />
            ) : field.control === "textarea" ? (
              <VibeTextAreaField
                autoComplete="off"
                disabled={pending}
                fieldId={`asset-source-${field.id}`}
                key={field.id}
                label={field.label}
                onChange={(event) => updateField(field.id, event.target.value)}
                rows={4}
                value={fields[field.id] ?? ""}
              />
            ) : (
              <VibeField
                autoComplete={field.control === "password" ? "new-password" : "off"}
                disabled={pending}
                fieldId={`asset-source-${field.id}`}
                key={field.id}
                label={field.label}
                onChange={(event) => updateField(field.id, event.target.value)}
                type={field.control}
                value={fields[field.id] ?? ""}
              />
            ),
          )}
          {providerId === "evm" && !isReauthorizing ? (
            <fieldset className="source-evm-chains" disabled={pending || !services.data}>
              <legend className="vibe-field__label">同步链</legend>
              {EVM_CHAINS.filter((chain) => providers.some((p) => p.id === chain)).map((chain) => {
                const description = descriptionFor(chain);
                return (
                  <label className="vibe-choice" key={chain}>
                    <VibeCheckbox
                      checked={evmChains.includes(chain)}
                      onCheckedChange={(checked) =>
                        setEvmChains(checked === true
                          ? [...evmChains, chain]
                          : evmChains.filter(value => value !== chain))
                      }
                    />
                    <span>{description.label}</span>
                  </label>
                );
              })}
            </fieldset>
          ) : null}
          {isEvm && (services.error ? (
            <VibeNotice tone="error" role="alert" actions={<VibeButton type="button" variant="text" onClick={services.reload}>重试</VibeButton>}>
              {services.error}
            </VibeNotice>
          ) : !services.data ? <p role="status">正在检查节点配置…</p>
            : missingNodes.length ? (
              <VibeNotice tone="info" actions={missingNodes.map(service => (
                <PluginServiceButton
                  key={service} service={service}
                  label={`配置 ${PLUGIN_SERVICES[service].field}`}
                  disabled={pending} onClose={services.reload}
                />
              ))}>
                {isReauthorizing ? "请先配置此钱包的节点。" : "请配置所选链的节点，或取消勾选暂不接入的链。"}
              </VibeNotice>
            ) : evmChains.length > 0 && !services.data.coinGecko.configured ? (
              <VibeNotice tone="info" actions={<PluginServiceButton
                service="coinGecko" label="配置 CoinGecko" disabled={pending} onClose={services.reload}
              />}>
                可以读取持仓数量。配置行情后才能估值。
              </VibeNotice>
            ) : null)}
          {!isEvm && selectedProvider.fieldHelp ? (
            <p className="source-field-help">{selectedProvider.fieldHelp}</p>
          ) : null}
        </div>
      )}
      <div className="asset-source-flow__actions">
        <VibeButton disabled={pending} onClick={leaveFlow} type="button" variant="text">
          取消
        </VibeButton>
        <VibeButton
          aria-busy={pending}
          disabled={pending || !ready}
          onClick={() => void start()}
          type="button"
          variant="primary"
        >
          {startLabel}
        </VibeButton>
      </div>
    </div>
  );
}
