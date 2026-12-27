"use client";

import { VibeSegmentedControl } from "@/ui/vibe/vibe-segmented-control";
import { Switch, SwitchThumb } from "@ui-sdk/react/switch";
import { useId } from "react";

import { TrendDotPattern } from "@/ui/trend-dot-pattern";
import { useWorkbenchDisplayPreferences } from "@/ui/workbench-display-preferences";

const PREVIEW_CURVE = "M4 78 C24 78 28 64 48 64 S76 72 92 60 S116 40 136 44 S164 60 184 42 S214 32 236 20 S280 28 316 12";

export function TrendAppearanceSettings() {
  const { showTrendDots, setShowTrendDots, trendLine, setTrendLine } = useWorkbenchDisplayPreferences();
  return <>
    <h2>走势图</h2>
    <div className="preference-row"><span>线型</span>
      <VibeSegmentedControl label="走势线型" value={trendLine === "linear" ? "linear" : "monotone"}
        onValueChange={setTrendLine}
        options={[{ value: "monotone", label: "曲线" }, { value: "linear", label: "折线" }]} />
    </div>
    <label className="preference-row">显示点阵
      <Switch className="vibe-switch" checked={showTrendDots} onCheckedChange={setShowTrendDots}>
        <SwitchThumb className="vibe-switch__thumb" />
      </Switch>
    </label>
  </>;
}

export function TrendPreview() {
  const id = useId();
  const patternId = `trend-preview-${id.replace(/[^a-zA-Z0-9]/g, "")}`;
  const { showTrendDots, trendLine } = useWorkbenchDisplayPreferences();
  const preview = trendLine === "linear" ? "M4 78 L48 64 L92 60 L136 44 L184 42 L236 20 L316 12" : PREVIEW_CURVE;

  return <svg aria-hidden="true" className="preference-preview__chart" viewBox="0 0 320 104">
    <defs><TrendDotPattern height={104} id={patternId} /></defs>
    <path className="preference-preview__fill" d={`${preview} L316 104 H4 Z`}
      fill={`url(#${patternId})`} opacity={showTrendDots ? 1 : 0} />
    <path d={preview} fill="none" stroke="var(--display)" strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} />
    <circle cx={316} cy={12} fill="var(--surface)" r={3} stroke="var(--display)" strokeWidth={2} />
  </svg>;
}
