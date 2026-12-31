"use client";

import { Switch, SwitchThumb } from "@ui-sdk/react/switch";
import { useId } from "react";
import { categoryOptions, categoryOf, type AccountPortfolio, type SourceCategory } from "@/domain/account-portfolio";
import { AssetSourceCommandFeedback, useAssetSourceCommand } from "./asset-source-command";
import { useSourceSettingDraft } from "./use-source-setting-draft";
import { VibeButton } from "./vibe/vibe-button";
import { VibeSelectField } from "./vibe/vibe-field";

export function AccountPortfolioForm({ source, local, busy }: {
  source: { id: string; kind: string; portfolio?: AccountPortfolio };
  local?: { key: string; revision: string; reload(): void };
  busy?: boolean;
}) {
  const id = useId();
  const saving = useAssetSourceCommand(local);
  const category = useSourceSettingDraft<SourceCategory>(categoryOf(source));
  const included = useSourceSettingDraft(source.portfolio?.included ?? (local ? undefined : true));
  const dirty = category.dirty || included.dirty;
  const blocked = busy || saving.blocked;
  return <form className="asset-source-detail__form" onSubmit={event => {
    event.preventDefault();
    if (!dirty || blocked || included.value === undefined) return;
    const portfolio = { category: category.value, included: included.value };
    void saving.run(source.id, { action: "portfolio", key: local?.key, portfolio }, () => {
      category.markSaved(portfolio.category);
      included.markSaved(portfolio.included);
    });
  }}>
    <div className="asset-source-detail__form-row">
      <VibeSelectField<SourceCategory> fieldId={id} label="投资分类" value={category.value} disabled={blocked}
        onValueChange={category.setValue} options={categoryOptions} />
      <div className="slim-actions">
        <span id={id + "-included"}>计入总资产</span>
        {included.value === undefined ? [true, false].map(value =>
          <VibeButton key={String(value)} type="button" variant="outline"
            disabled={blocked} onClick={() => included.setValue(value)}>{value ? "计入" : "不计入"}</VibeButton>
        ) : <Switch className="vibe-switch" aria-labelledby={id + "-included"} checked={included.value} disabled={blocked}
          onCheckedChange={included.setValue}>
          <SwitchThumb className="vibe-switch__thumb" />
        </Switch>}
        <VibeButton type="submit" variant="outline" disabled={!dirty || blocked || included.value === undefined}>
          {saving.pending ? "正在保存…" : "保存设置"}
        </VibeButton>
      </div>
    </div>
    {category.dirty && <small className="trend-note">{category.value === "未归类"
      ? "从今天起不参与收益统计。" : "从今天起计入" + category.value + "收益账本。"}{local && "仅在本机生效。"}</small>}
    {category.saved && included.saved && !dirty && <small role="status">已保存</small>}
    <AssetSourceCommandFeedback failure={saving.failure} onContinue={saving.continueAfterCheck} />
  </form>;
}
