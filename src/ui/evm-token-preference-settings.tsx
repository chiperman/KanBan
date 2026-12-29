"use client";

import { useState } from "react";

import type { EvmAssetChoice } from "@/domain/evm-token-preferences";
import { useAssetRefresh } from "@/ui/asset-refresh-provider";
import { EvmAssetPicker } from "@/ui/evm-asset-picker";
import { VibeButton } from "@/ui/vibe/vibe-button";
import { VibeDialog } from "@/ui/vibe/vibe-dialog";
import { VibeNotice } from "@/ui/vibe/vibe-notice";
import { AssetSourceCommandFeedback, useAssetSourceCommand } from "@/ui/asset-source-command";

export function EvmTokenPreferenceSettings({
  sourceId,
  name,
  assets,
}: {
  sourceId: string;
  name: string;
  assets: EvmAssetChoice[];
}) {
  const saving = useAssetSourceCommand();
  const refresh = useAssetRefresh();
  const status = refresh.sourceStatus(sourceId);
  const updating = status.state === "refreshing";
  const pendingCommand = saving.pendingRequest?.command;
  const { busy, blocked, refreshing } = saving;
  const [saved, setSaved] = useState(false);
  const [nativeToRemove, setNativeToRemove] = useState<EvmAssetChoice | null>(null);

  async function updatePreference(token: EvmAssetChoice, status: "included" | "ignored") {
    if (!saving.clearFailure()) return;
    setSaved(false);
    await saving.run(sourceId, {
      action: "evm-token-preference",
      assetKeys: [token.sourceAsset],
      status,
    }, () => {
      setNativeToRemove(null);
      setSaved(true);
      if (status === "included") void refresh.request({ reason: "manual-source", sourceId });
      else refresh.dataChanged();
    });
  }

  function toggle(asset: EvmAssetChoice) {
    if (asset.followed && asset.sourceAsset.endsWith(":native")) {
      if (!saving.clearFailure()) return;
      setSaved(false);
      setNativeToRemove(asset);
    } else {
      void updatePreference(asset, asset.followed ? "ignored" : "included");
    }
  }

  return (
    <section className="settings-section evm-token-settings" aria-labelledby="evm-token-settings-title"
      data-testid="evm-token-preference-settings">
      <h2 id="evm-token-settings-title">{name}</h2>
      <EvmAssetPicker
        assets={assets}
        disabled={blocked || updating}
        pendingKey={pendingCommand?.action === "evm-token-preference" ? pendingCommand.assetKeys[0] : undefined}
        onToggle={toggle}
      />
      {saved && (status.state === "error" ? (
        <VibeNotice role="alert" tone="warning" actions={<VibeButton type="button" variant="text"
          onClick={() => void refresh.request({ reason: "manual-source", sourceId })}>重试</VibeButton>}>
          关注范围已保存，钱包刷新失败。
        </VibeNotice>
      ) : <VibeNotice role="status" tone="success">
        {updating || refreshing ? "关注范围已保存，正在更新…" : "关注范围已保存。"}
      </VibeNotice>)}
      {!nativeToRemove ? <AssetSourceCommandFeedback failure={saving.failure} focusRecoveryOnMount onContinue={saving.continueAfterCheck} /> : null}

      {nativeToRemove ? (
        <VibeDialog
          actions={
            <>
              <VibeButton
                disabled={busy}
                onClick={() => setNativeToRemove(null)}
                type="button"
                variant="text"
              >
                取消
              </VibeButton>
              {!saving.needsCheck ? (
                <VibeButton
                  disabled={blocked || updating}
                  onClick={() => void updatePreference(nativeToRemove, "ignored")}
                  type="button"
                >
                  {busy ? "正在保存…" : saving.failure ? "重试" : "确认取消关注"}
                </VibeButton>
              ) : null}
            </>
          }
          description="此后不再计入资产总额和收益，不会转移链上资产。"
          onClose={() => setNativeToRemove(null)}
          pending={busy}
          title={`取消关注 ${nativeToRemove.symbol ?? "原生币"}`}
          titleId="ignore-native-asset-dialog-title"
        >
          <AssetSourceCommandFeedback failure={saving.failure} onContinue={saving.continueAfterCheck} />
        </VibeDialog>
      ) : null}
    </section>
  );
}
