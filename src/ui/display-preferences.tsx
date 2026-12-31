"use client";

import { VibeSegmentedControl } from "./vibe/vibe-segmented-control";
import { ThemeSwitcher } from "./theme-switcher";
import { TrendAppearanceSettings, TrendPreview } from "./trend-appearance-settings";
import { useEffect, useState } from "react";

import {
  DEFAULT_PROFIT_COLOR_SCHEME,
  isProfitColorScheme,
  PROFIT_COLOR_SCHEME_COOKIE_KEY,
  PROFIT_COLOR_SCHEME_STORAGE_KEY,
  type ProfitColorScheme,
} from "@/ui/profit-color-scheme";

const OPTIONS: Array<{
  label: string;
  value: ProfitColorScheme;
}> = [
  {
    value: "red-up",
    label: "红涨绿跌",
  },
  {
    value: "green-up",
    label: "绿涨红跌",
  },
];

function persistScheme(value: ProfitColorScheme) {
  try {
    window.localStorage.setItem(PROFIT_COLOR_SCHEME_STORAGE_KEY, value);
  } catch {
    // The current page can still use the selected scheme.
  }
  document.cookie = `${PROFIT_COLOR_SCHEME_COOKIE_KEY}=${value}; Path=/; Max-Age=31536000; SameSite=Lax`;
}

export function DisplayPreferences({
  initialScheme,
}: {
  initialScheme: ProfitColorScheme | null;
}) {
  const [scheme, setScheme] = useState<ProfitColorScheme>(
    initialScheme ?? DEFAULT_PROFIT_COLOR_SCHEME,
  );
  const [ready, setReady] = useState(initialScheme !== null);

  useEffect(() => {
    if (initialScheme !== null) {
      persistScheme(initialScheme);
      return;
    }

    let restoredScheme = DEFAULT_PROFIT_COLOR_SCHEME;
    try {
      const saved = window.localStorage.getItem(
        PROFIT_COLOR_SCHEME_STORAGE_KEY,
      );
      if (isProfitColorScheme(saved)) restoredScheme = saved;
    } catch {
      // The settings page can still use the default when storage is unavailable.
    }
    setScheme(restoredScheme);
    persistScheme(restoredScheme);
    setReady(true);
  }, [initialScheme]);

  function selectScheme(value: ProfitColorScheme) {
    setScheme(value);
    persistScheme(value);
  }

  return <section aria-label="显示偏好" className="display-preferences" data-ready={ready}>
    <div className="display-preferences__options">
      <h2>显示</h2>
      <div className="preference-row preference-row--theme"><span>外观</span><ThemeSwitcher options /></div>
      <div className="preference-row"><span>涨跌颜色</span>
        <VibeSegmentedControl label="涨跌颜色" options={OPTIONS} value={scheme} onValueChange={selectScheme} />
      </div>
      <TrendAppearanceSettings />
    </div>
    <aside className="preference-preview" aria-label="效果预览">
      <h2>效果预览</h2>
      <div className="preference-preview__metrics">
        <div>今日收益<strong className="profit-color-value" data-profit-color-scheme={scheme} data-profit-direction="positive">+12.34%</strong></div>
        <div>昨日收益<strong className="profit-color-value" data-profit-color-scheme={scheme} data-profit-direction="negative">−5.67%</strong></div>
      </div>
      <TrendPreview />
    </aside>
  </section>;
}
