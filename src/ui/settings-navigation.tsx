"use client";

import { useEffect } from "react";
import { VibeLink } from "./vibe/vibe-button";
import { VibeIcon } from "./vibe/vibe-icon";
import { externalServicesHref, revisitAnchoredSettings, SETTINGS_SECTIONS, settingsHref } from "./workbench-navigation";

export function SettingsNavigation({ view, from }: {
  view: typeof SETTINGS_SECTIONS[number]["view"];
  from: string;
}) {
  useEffect(() => {
    if (view !== "data") return;
    function follow() {
      if (window.location.hash === "#external-services") {
        window.location.replace(settingsHref(externalServicesHref, from));
      }
    }
    follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, [view, from]);

  return (
    <nav className="settings-sections" aria-label="设置分类">
      {SETTINGS_SECTIONS.map(section => {
        const href = settingsHref(section.href, from);
        return (
          <VibeLink key={section.view} variant="tab" aria-current={view === section.view ? "page" : undefined}
            href={href} prefetch={false} onNavigate={event => {
              if (!revisitAnchoredSettings(href)) return;
              event.preventDefault();
              window.location.assign(href);
            }}>
            <VibeIcon name={section.icon} />{section.label}
          </VibeLink>
        );
      })}
    </nav>
  );
}
