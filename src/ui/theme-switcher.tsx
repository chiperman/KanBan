"use client";

import { useEffect, useLayoutEffect, useState } from "react";

import { VibeSegmentedControl } from "./vibe/vibe-segmented-control";
import { THEME_STORAGE_KEY } from "@/ui/theme-bootstrap";
import {
  VibeIcon,
  type VibeIconName,
} from "@/ui/vibe/vibe-icon";
import { VibeButton } from "@/ui/vibe/vibe-button";
import { VibeTooltip } from "@/ui/vibe/vibe-tooltip";

type ThemeChoice = "light" | "dark" | "system";

const THEME_ORDER: ThemeChoice[] = ["system", "light", "dark"];
const THEME_LABELS: Record<ThemeChoice, string> = {
  light: "浅色",
  dark: "深色",
  system: "跟随系统",
};

function resolveTheme(choice: ThemeChoice): "light" | "dark" {
  if (choice !== "system") return choice;
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

function applyTheme(choice: ThemeChoice): void {
  const resolved = resolveTheme(choice);
  document.documentElement.dataset.theme = resolved;
  document.documentElement.classList.toggle("dark", resolved === "dark");
  document.documentElement.dataset.themeChoice = choice;
}

function readSavedChoice(): ThemeChoice {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    return saved === "light" || saved === "dark" || saved === "system"
      ? saved
      : "system";
  } catch {
    return "system";
  }
}

function isDemoModeLocation(): boolean {
  return new URLSearchParams(window.location.search).get("mode") === "demo";
}

export function ThemeInitializer() {
  useLayoutEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const initialChoice =
      isDemoModeLocation() ? "system" : readSavedChoice();
    const updateSystemTheme = () => {
      if (document.documentElement.dataset.themeChoice === "system") {
        applyTheme("system");
      }
    };

    applyTheme(initialChoice);
    media.addEventListener("change", updateSystemTheme);
    return () => media.removeEventListener("change", updateSystemTheme);
  }, []);

  return null;
}

const THEME_ICONS: Record<Exclude<ThemeChoice, "system">, VibeIconName> = {
  light: "sun",
  dark: "moon",
};

function ThemeIcon({ choice }: { choice: ThemeChoice }) {
  if (choice === "system") {
    return <VibeIcon name="computer" />;
  }
  return <VibeIcon name={THEME_ICONS[choice]} />;
}

export function ThemeSwitcher({
  persist = true,
  showLabel = false,
  tooltipSide = "bottom",
  options = false,
}: {
  options?: boolean;
  persist?: boolean;
  showLabel?: boolean;
  tooltipSide?: "bottom" | "right";
}) {
  const [choice, setChoice] = useState<ThemeChoice>("system");
  const [systemDark, setSystemDark] = useState(false);

  useEffect(() => {
    const savedChoice = persist ? readSavedChoice() : "system";
    setChoice(savedChoice);
    applyTheme(savedChoice);
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const reflect = () => setSystemDark(media.matches);
    reflect();
    media.addEventListener("change", reflect);
    return () => media.removeEventListener("change", reflect);
  }, [persist]);

  function selectTheme(nextChoice: ThemeChoice) {
    if (persist) {
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, nextChoice);
      } catch {
        // The current page can still use the selected theme when storage is unavailable.
      }
    }
    setChoice(nextChoice);
    applyTheme(nextChoice);
  }

  if (options) return <VibeSegmentedControl label="外观" value={choice}
    options={THEME_ORDER.map(value => ({ value, label: THEME_LABELS[value] }))}
    onValueChange={selectTheme} />;

  const dark = choice === "system" ? systemDark : choice === "dark";
  const nextChoice = dark ? "light" : "dark";

  const tooltipLabel = `当前为${THEME_LABELS[choice]}，切换为${THEME_LABELS[nextChoice]}`;

  return (
    <VibeTooltip align="end" label={tooltipLabel} side={tooltipSide}>
      <VibeButton
        type="button"
        shape={showLabel ? "default" : "square"}
        variant="text"
        className={showLabel ? "theme-toggle theme-toggle--labeled" : "theme-toggle"}
        aria-label={`当前主题为${THEME_LABELS[choice]}，切换为${THEME_LABELS[nextChoice]}`}
        onClick={() => selectTheme(nextChoice)}
      >
        <ThemeIcon choice={nextChoice} />
        {showLabel ? <span className="workbench-control-label">外观 · {THEME_LABELS[choice]}</span> : null}
      </VibeButton>
    </VibeTooltip>
  );
}
