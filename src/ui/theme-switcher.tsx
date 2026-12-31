"use client";

import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";

import { VibeSegmentedControl } from "./vibe/vibe-segmented-control";
import { THEME_STORAGE_KEY } from "@/ui/theme-bootstrap";
import { VibeIcon } from "@/ui/vibe/vibe-icon";
import { VibeButton } from "@/ui/vibe/vibe-button";
import { VibeTooltip } from "@/ui/vibe/vibe-tooltip";

type ThemeChoice = "light" | "dark" | "system";

const THEME_ORDER: ThemeChoice[] = ["system", "light", "dark"];
const THEME_LABELS: Record<ThemeChoice, string> = {
  light: "浅色",
  dark: "深色",
  system: "跟随系统",
};

type Theme = { choice: ThemeChoice; resolved: "light" | "dark" };

const ThemeContext = createContext<{
  theme: Theme | null;
  selectTheme(choice: ThemeChoice): void;
} | null>(null);

function readSavedChoice(): ThemeChoice {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    return saved === "light" || saved === "dark" ? saved : "system";
  } catch {
    return "system";
  }
}

function applyTheme(choice: ThemeChoice): Theme {
  const resolved = choice === "system"
    ? window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"
    : choice;
  const root = document.documentElement;
  root.dataset.themeChoice = choice;
  root.dataset.theme = resolved;
  root.classList.toggle("dark", resolved === "dark");
  return { choice, resolved };
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const demo = useSearchParams().get("mode") === "demo";
  const [theme, setTheme] = useState<Theme | null>(null);

  useLayoutEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    function updateSystemTheme() {
      if (document.documentElement.dataset.themeChoice === "system") setTheme(applyTheme("system"));
    }
    function syncStorage(event: StorageEvent) {
      if (event.key === THEME_STORAGE_KEY || event.key === null) setTheme(applyTheme(readSavedChoice()));
    }
    setTheme(applyTheme(demo ? "system" : readSavedChoice()));
    media.addEventListener("change", updateSystemTheme);
    if (!demo) window.addEventListener("storage", syncStorage);
    return () => {
      media.removeEventListener("change", updateSystemTheme);
      window.removeEventListener("storage", syncStorage);
    };
  }, [demo]);

  function selectTheme(choice: ThemeChoice) {
    setTheme(applyTheme(choice));
    if (demo) return;
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, choice);
    } catch {
      // 存储受限时仍保留当前会话的选择。
    }
  }

  return <ThemeContext.Provider value={{ theme, selectTheme }}>{children}</ThemeContext.Provider>;
}

export function ThemeSwitcher({ showLabel = false, options = false }: {
  options?: boolean;
  showLabel?: boolean;
}) {
  const context = useContext(ThemeContext);
  if (!context) throw new Error("ThemeSwitcher requires ThemeProvider");
  const { theme, selectTheme } = context;
  // 首帧由 head 中写入的 data-theme-choice 标出选择，避免先选中默认项。
  if (options) return <VibeSegmentedControl label="外观" value={theme?.choice ?? null}
    options={THEME_ORDER.map(value => ({ value, label: THEME_LABELS[value] }))}
    onValueChange={selectTheme} />;

  const nextChoice = theme?.resolved === "dark" ? "light" : "dark";
  const currentLabel = theme ? THEME_LABELS[theme.choice] : "跟随系统";
  const label = `当前主题为${currentLabel}，切换为${THEME_LABELS[nextChoice]}`;
  return (
    <VibeTooltip align="end" label={label}>
      <VibeButton
        type="button"
        shape={showLabel ? "default" : "square"}
        variant="text"
        className={showLabel ? "theme-toggle theme-toggle--labeled" : "theme-toggle"}
        aria-label={theme ? label : "切换外观"}
        onClick={() => selectTheme(nextChoice)}
      >
        <VibeIcon name="sun" className="theme-toggle__sun" />
        <VibeIcon name="moon" className="theme-toggle__moon" />
        {showLabel ? <span className="workbench-control-label">外观 · {currentLabel}</span> : null}
      </VibeButton>
    </VibeTooltip>
  );
}
