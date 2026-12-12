"use client";

import { useState } from "react";

import type { EvmPreferenceGroups, PreferenceAsset } from "@/ui/evm-token-preference-model";
import { VibeButton } from "@/ui/vibe/vibe-button";
import { VibeDialog } from "@/ui/vibe/vibe-dialog";
import { VibeNotice } from "@/ui/vibe/vibe-notice";
import { AssetSourceCommandFeedback, useAssetSourceCommand } from "@/ui/asset-source-command";

type PreferenceStatus = "included" | "ignored" | "unrecognized";

const CHANGE_LABEL = {
  pending: "需要关注",
  ignored: "恢复显示",
  included: "取消关注",
};

const GROUPS = [
  { key: "recognized", title: "已识别资产", id: "recognized-evm-assets-title" },
  { key: "pending", title: "待确认资产", id: "pending-evm-token-settings-title" },
  { key: "ignored", title: "已忽略资产", id: "ignored-evm-token-settings-title" },
  { key: "included", title: "已关注资产", id: "included-evm-token-settings-title" },
] as const;

export function EvmTokenPreferenceSettings({
  sourceId,
  name,
  network,
  assets,
}: {
  sourceId: string;
  name: string;
  network: string;
  assets: EvmPreferenceGroups;
}) {
  const saving = useAssetSourceCommand();
  const pendingCommand = saving.pendingRequest?.command;
  const { busy, blocked, refreshing } = saving;
  const [saved, setSaved] = useState(false);
  const [nativeAssetToIgnore, setNativeAssetToIgnore] = useState<PreferenceAsset | null>(null);
  const groups = GROUPS.filter(group => assets[group.key].length > 0);

  async function updatePreference(token: PreferenceAsset, status: PreferenceStatus) {
    if (!saving.clearFailure()) return;
    setSaved(false);
    await saving.run(sourceId, {
      action: "evm-token-preference",
      assetKeys: [token.sourceAsset],
      status,
    }, () => {
      setNativeAssetToIgnore(null);
      setSaved(true);
    });
  }

  function ignoreAsset(asset: PreferenceAsset) {
    if (!asset.sourceAsset.endsWith(":native")) {
      void updatePreference(asset, "ignored");
      return;
    }
    if (!saving.clearFailure()) return;
    setSaved(false);
    setNativeAssetToIgnore(asset);
  }

  function actions(group: keyof EvmPreferenceGroups, token: PreferenceAsset) {
    const pendingStatus = pendingCommand?.action === "evm-token-preference" &&
      pendingCommand.assetKeys.includes(token.sourceAsset) ? pendingCommand.status : null;
    const ignore = (
      <VibeButton disabled={blocked} onClick={() => ignoreAsset(token)} type="button" variant="text">
        {pendingStatus === "ignored" ? "正在保存…" : "忽略"}
      </VibeButton>
    );
    if (group === "recognized") return ignore;
    const changeStatus = group === "pending" ? "included" : "unrecognized";
    const change = (
      <VibeButton
        disabled={blocked}
        onClick={() => void updatePreference(token, changeStatus)}
        type="button"
        variant="outline"
      >
        {pendingStatus === changeStatus ? "正在保存…" : CHANGE_LABEL[group]}
      </VibeButton>
    );
    if (group === "ignored") return change;
    if (group === "pending") return <div className="evm-token-settings__actions">{change}{ignore}</div>;
    return <>{change}{ignore}</>;
  }

  return (
    <section
      className="settings-section evm-token-settings"
      aria-labelledby="evm-token-settings-title"
      data-testid="evm-token-preference-settings"
    >
      <div className="evm-token-settings__head">
        <h2 id="evm-token-settings-title">资产范围</h2>
      </div>

      {groups.map(({ key, title, id }) => (
        <section
          key={key}
          className="evm-token-settings__group"
          aria-labelledby={id}
          data-testid={key === "recognized" ? "recognized-evm-assets" : undefined}
        >
          <div className="evm-token-settings__group-head">
            <div><h3 id={id}>{title}</h3></div>
            <span>{assets[key].length} 项</span>
          </div>
          <div className="evm-token-settings__source">
            <p>
              <strong>{name}</strong>
              <span>{network}</span>
            </p>
            <ol>
              {assets[key].map(token => (
                <li key={token.sourceAsset} data-asset-key={token.sourceAsset}>
                  <div>
                    <strong>{token.symbol ?? "未识别代币"}</strong>
                    <span>{token.sourceAsset}</span>
                    {token.detail !== null ? <small>{token.detail}</small> : null}
                  </div>
                  {actions(key, token)}
                </li>
              ))}
            </ol>
          </div>
        </section>
      ))}

      {groups.length === 0 ? (
        <p className="evm-token-settings__empty">
          暂无可管理资产
        </p>
      ) : null}

      <div role="status">{saved ? <VibeNotice tone="success">{refreshing ? "资产范围已保存，正在更新页面…" : "资产范围已保存。"}</VibeNotice> : null}</div>
      {!nativeAssetToIgnore ? <AssetSourceCommandFeedback failure={saving.failure} focusRecoveryOnMount onContinue={saving.continueAfterCheck} /> : null}

      {nativeAssetToIgnore ? (
        <VibeDialog
          actions={
            <>
              <VibeButton
                disabled={busy}
                onClick={() => setNativeAssetToIgnore(null)}
                type="button"
                variant="text"
              >
                取消
              </VibeButton>
              {!saving.needsCheck ? (
                <VibeButton
                  disabled={blocked}
                  onClick={() => void updatePreference(nativeAssetToIgnore, "ignored")}
                  type="button"
                >
                  {busy ? "正在保存…" : saving.failure ? "重试忽略" : "仍要忽略"}
                </VibeButton>
              ) : null}
            </>
          }
          description="不计入总额，不影响链上资产。"
          onClose={() => setNativeAssetToIgnore(null)}
          pending={busy}
          title={`确认忽略 ${nativeAssetToIgnore.symbol ?? "原生币"}`}
          titleId="ignore-native-asset-dialog-title"
        >
          <AssetSourceCommandFeedback failure={saving.failure} onContinue={saving.continueAfterCheck} />
        </VibeDialog>
      ) : null}
    </section>
  );
}
