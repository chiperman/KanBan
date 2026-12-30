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
    function follow() {
      if (view === "data" && window.location.hash === "#external-services") {
        window.location.replace(settingsHref(externalServicesHref, from));
        return;
      }
      // 原生锚点会产生空历史状态。让 App Router 登记当前地址，跨分类后退时才能恢复对应页面。
      if (window.location.hash && window.history.state === null) {
        window.history.replaceState(null, "", window.location.href);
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
