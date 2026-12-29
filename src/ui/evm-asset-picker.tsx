"use client";

import { useId, useState } from "react";

import type { EvmAssetChoice } from "@/domain/evm-token-preferences";
import { VibeButton } from "@/ui/vibe/vibe-button";
import { VibeSearchField } from "@/ui/vibe/vibe-field";
import { VibeSegmentedControl } from "@/ui/vibe/vibe-segmented-control";

export function EvmAssetPicker({ assets, disabled, onToggle, pendingKey }: {
  assets: EvmAssetChoice[];
  disabled: boolean;
  onToggle(asset: EvmAssetChoice): void;
  pendingKey?: string;
}) {
  const id = useId();
  const [view, setView] = useState<"followed" | "all">("followed");
  const [query, setQuery] = useState("");
  const search = query.trim().toLowerCase();
  const visible = assets.filter(asset => (view === "all" || asset.followed) &&
    (!search || asset.symbol?.toLowerCase().includes(search) || asset.sourceAsset.includes(search)));

  return <div className="evm-token-settings__source">
    <div className="evm-token-settings__toolbar">
      <VibeSegmentedControl
        label="关注范围"
        options={[{ value: "followed", label: "已关注" }, { value: "all", label: "全部资产" }]}
        value={view}
        onValueChange={next => { setView(next); setQuery(""); }}
      />
      <VibeSearchField fieldId={id} hideLabel label="搜索代币" placeholder="代币名称或合约地址" value={query} onValueChange={setQuery} />
    </div>
    {visible.length ? <ol>
      {visible.map(asset => {
        const { sourceAsset, symbol, followed } = asset;
        const action = followed ? "取消关注" : "关注";
        const detail = sourceAsset.endsWith(":native") ? "原生币" : sourceAsset.split(":")[2];
        return <li key={sourceAsset} data-asset-key={sourceAsset}>
          <div>
            <strong><bdi>{symbol ?? "未知代币"}</bdi></strong>
            <span dir="ltr">{detail}</span>
          </div>
          <VibeButton
            type="button"
            variant={followed ? "text" : "outline"}
            aria-label={action + " " + (symbol ?? "未知代币") + " " + detail}
            disabled={disabled}
            onClick={() => onToggle(asset)}
          >{pendingKey === sourceAsset ? "保存中…" : action}</VibeButton>
        </li>;
      })}
    </ol> : <p className="evm-token-settings__empty" role="status">
      {search ? "没有匹配的资产" : "暂无关注资产"}
      {view === "followed" && <VibeButton type="button" variant="text" onClick={() => setView("all")}>查看全部资产</VibeButton>}
    </p>}
  </div>;
}
