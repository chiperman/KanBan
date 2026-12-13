"use client";

import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import {
  type ReactNode,
  useEffect,
  useState,
} from "react";

import { WORKBENCH_DESTINATIONS } from "@/ui/workbench-navigation";
import { nextShanghaiMidnight } from "@/ui/shanghai-date-time";
import { CommandMenu } from "@/ui/command-menu";
import { LogoutButton } from "@/ui/logout-button";
import { ThemeSwitcher } from "@/ui/theme-switcher";
import {
  useWorkbenchDisplayPreferences,
} from "@/ui/workbench-display-preferences";
import { VibeLink, VibeToggle } from "@/ui/vibe/vibe-button";
import { VibeIcon } from "@/ui/vibe/vibe-icon";
import { VibeTooltip } from "@/ui/vibe/vibe-tooltip";
import {
  AssetRefreshAvailabilityProvider,
  type AssetRefreshRegistration,
  useAssetRefresh,
} from "@/ui/asset-refresh-provider";

const PRIMARY_DESTINATIONS = WORKBENCH_DESTINATIONS;
type WorkbenchDestination = (typeof PRIMARY_DESTINATIONS)[number];

function isCurrentDestination(pathname: string, href: string) {
  if (href === "/assets" && pathname.startsWith("/asset-sources")) return true;
  return href === "/"
    ? pathname === href
    : pathname === href || pathname.startsWith(`${href}/`);
}

function WorkbenchDestinationLinks({
  destinations = PRIMARY_DESTINATIONS,
  mobile = false,
  compact = false,
  pendingHref,
  onNavigate,
}: {
  destinations?: readonly WorkbenchDestination[];
  mobile?: boolean;
  compact?: boolean;
  pendingHref?: string | null;
  onNavigate: (href: string) => void;
}) {
  const pathname = usePathname();

  return (
    <>
      {destinations.map(({ href, icon, label, shortLabel }) => {
        const pending = pendingHref === href && href !== pathname;
        const link = <VibeLink
          aria-busy={pending || undefined}
          aria-label={label}
          aria-current={
            isCurrentDestination(pathname, href) ? "page" : undefined
          }
          className="workbench-navigation-link"
          href={href}
          key={href}
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
            onNavigate(href);
          }}
          variant="text"
        >
          <VibeIcon name={icon} className="workbench-navigation-icon" still={pending} />
          <span className="workbench-navigation-link__label">{mobile ? shortLabel : label}</span>
        </VibeLink>;
        return compact ? <VibeTooltip key={href} label={label} side="right">{link}</VibeTooltip> : link;
      })}
    </>
  );
}

function WorkbenchPrivacyToggle() {
  const { showSensitiveInfo, toggleSensitiveInfo } =
    useWorkbenchDisplayPreferences();

  return (
    <VibeTooltip label="隐藏或显示关键信息" side="right">
      <VibeToggle
        aria-label="隐藏关键信息"
        pressed={!showSensitiveInfo}
        className="workbench-privacy-toggle"
        data-testid="global-sensitive-info-toggle"
        onPressedChange={toggleSensitiveInfo}
        variant="outline"
      >
        <VibeIcon name={showSensitiveInfo ? "eye" : "eye-off"} />
        <span className="workbench-control-label">{showSensitiveInfo ? "隐藏关键信息" : "显示关键信息"}</span>
      </VibeToggle>
    </VibeTooltip>
  );
}

function WorkbenchUtilities({ refreshEnabled }: { refreshEnabled: boolean }) {
  return (
    <div className="workbench-utilities" data-testid="workbench-utilities">
      <div className="workbench-utility-group">
        <div className="workbench-utility-group__controls workbench-utility-primary">
          <WorkbenchPrivacyToggle />
          <div className="workbench-command">
            <CommandMenu refreshEnabled={refreshEnabled} />
          </div>
        </div>
      </div>
      <div className="workbench-utility-group">
        <div className="workbench-utility-group__controls workbench-utility-actions">
          <ThemeSwitcher showLabel tooltipSide="right" />
          <LogoutButton showLabel tooltipSide="right" />
        </div>
      </div>
    </div>
  );
}

export function WorkbenchShell({
  children,
  currentDay,
  refreshRegistration,
  refreshEnabled,
}: {
  children: ReactNode;
  currentDay?: string;
  refreshRegistration?: AssetRefreshRegistration;
  refreshEnabled: boolean;
}) {
  const { register } = useAssetRefresh();
  const { sidebarCollapsed, toggleSidebar } = useWorkbenchDisplayPreferences();
  const pathname = usePathname();
  const router = useRouter();
  const [pendingHref, setPendingHref] = useState<string | null>(null);

  useEffect(() => {
    if (!currentDay) return;
    const midnight = nextShanghaiMidnight(currentDay);
    let timer: number | undefined;
    function schedule() {
      window.clearTimeout(timer);
      if (document.visibilityState !== "visible") return;
      timer = window.setTimeout(() => {
        if (Date.now() < midnight) schedule();
        else if (document.visibilityState === "visible") router.refresh();
      }, Math.max(0, midnight - Date.now()));
    }
    schedule();
    document.addEventListener("visibilitychange", schedule);
    window.addEventListener("pageshow", schedule);
    window.addEventListener("focus", schedule);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", schedule);
      window.removeEventListener("pageshow", schedule);
      window.removeEventListener("focus", schedule);
    };
  }, [currentDay, router]);

  // App Router 无加载反馈；点击侧栏后保持该反馈，直到 pathname 真正变化或超时兜底。
  useEffect(() => {
    if (pendingHref === null) return;
    if (pathname === pendingHref) {
      setPendingHref(null);
      return;
    }
    const timer = window.setTimeout(() => setPendingHref(null), 8000);
    return () => window.clearTimeout(timer);
  }, [pendingHref, pathname]);

  useEffect(() => {
    if (refreshRegistration !== undefined) register(refreshRegistration);
  }, [refreshRegistration, register]);

  return (
    <div className="workbench-shell" data-sidebar-collapsed={sidebarCollapsed} data-testid="workbench-shell">
      <aside
        aria-label="工作台导航与工具"
        className="workbench-sidebar"
        data-testid="workbench-sidebar"
        id="workbench-sidebar"
      >
        <div className="workbench-sidebar__head">
          <VibeLink
            aria-label="返回资产总览"
            className="workbench-navigation-brand workbench-navigation-brand--home"
            href="/"
            variant="text"
          >
            <Image
              alt=""
              className="workbench-navigation-brand-icon"
              height={24}
              preload
              src="/icon.svg"
              width={24}
            />
            <span className="workbench-navigation-brand-copy">
              <strong>资产看板</strong>
            </span>
          </VibeLink>
          <VibeToggle
            data-kubai-trigger=""
            aria-label="侧边栏紧凑模式"
            aria-expanded={!sidebarCollapsed}
            aria-controls="workbench-sidebar"
            className={sidebarCollapsed
              ? "workbench-navigation-brand workbench-navigation-brand--expand"
              : "workbench-sidebar-toggle"}
            onPressedChange={toggleSidebar}
            pressed={sidebarCollapsed}
            title={sidebarCollapsed ? "展开侧边栏" : "收起侧边栏"}
            variant="text"
          >
            {sidebarCollapsed ? (
              <>
                <Image
                  alt=""
                  className="workbench-navigation-brand-icon"
                  height={24}
                  preload
                  src="/icon.svg"
                  width={24}
                />
                <span aria-hidden="true" className="workbench-navigation-brand-expand-icon">
                  <VibeIcon name="panel-right" />
                </span>
              </>
            ) : <VibeIcon name="panel-left" />}
          </VibeToggle>
        </div>
        <nav
          aria-label="工作台主导航"
          className="workbench-navigation workbench-desktop-navigation"
          data-testid="workbench-desktop-navigation"
        >
          <div className="workbench-navigation-links">
            <WorkbenchDestinationLinks
              destinations={PRIMARY_DESTINATIONS.slice(0, 3)}
              compact={sidebarCollapsed}
              pendingHref={pendingHref}
              onNavigate={setPendingHref}
            />
          </div>
        </nav>
        <nav aria-label="设置导航" className="workbench-navigation workbench-desktop-navigation workbench-settings-navigation">
          <WorkbenchDestinationLinks
            destinations={[PRIMARY_DESTINATIONS[3]]}
            compact={sidebarCollapsed}
            pendingHref={pendingHref}
            onNavigate={setPendingHref}
          />
        </nav>
        <WorkbenchUtilities refreshEnabled={refreshEnabled} />
      </aside>
      <div className="workbench-shell-content">
        <AssetRefreshAvailabilityProvider sources={refreshRegistration?.sources}>
          {children}
        </AssetRefreshAvailabilityProvider>
      </div>
      <nav
        aria-label="工作台主导航"
        className="workbench-navigation workbench-mobile-navigation"
        data-testid="workbench-mobile-navigation"
      >
        <WorkbenchDestinationLinks
          mobile
          pendingHref={pendingHref}
          onNavigate={setPendingHref}
        />
      </nav>
    </div>
  );
}
