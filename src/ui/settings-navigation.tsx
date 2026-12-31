"use client";

import { useEffect } from "react";
import { VibeLink } from "./vibe/vibe-button";
import { VibeIcon } from "./vibe/vibe-icon";
import { externalServicesHref, revisitsAnchoredEntry, SETTINGS_SECTIONS, settingsHref } from "./workbench-navigation";

export function followSettingsLink(href: string, event: { preventDefault(): void }) {
  if (!revisitsAnchoredEntry(href)) return;
  event.preventDefault();
  window.location.assign(href);
}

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
    <>
      <header className="settings-heading">
        <h1>设置</h1>
        <VibeLink variant="text" shape="square" aria-label="关闭设置" href={from}
          onNavigate={event => followSettingsLink(from, event)}>
          <VibeIcon name="close" />
        </VibeLink>
      </header>
      <nav className="settings-sections" aria-label="设置分类">
        {SETTINGS_SECTIONS.map(section => {
          const href = settingsHref(section.href, from);
          return (
            <VibeLink key={section.view} variant="tab" aria-current={view === section.view ? "page" : undefined}
              href={href} prefetch={false} onNavigate={event => followSettingsLink(href, event)}>
              <VibeIcon name={section.icon} />{section.label}
            </VibeLink>
          );
        })}
      </nav>
    </>
  );
}
