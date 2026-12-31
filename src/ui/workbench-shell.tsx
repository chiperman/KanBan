"use client";

import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import Image from "next/image";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import {
  type ReactNode,
  memo,
  useEffect,
  useLayoutEffect,
  useState,
} from "react";

import { usePortfolioNavigation } from "./portfolio-navigation-context";
import { WorkbenchActionSlot } from "./workbench-page-header";
import { PRIMARY_DESTINATIONS, SETTINGS_DESTINATION, settingsHrefFromLocation } from "@/ui/workbench-navigation";
import { nextShanghaiMidnight } from "@/ui/shanghai-date-time";
import { followSettingsLink } from "@/ui/settings-navigation";
import { PortfolioActions } from "@/ui/assets-header";
import { CommandMenu } from "@/ui/command-menu";
import { LogoutButton } from "@/ui/logout-button";
import { ThemeSwitcher } from "@/ui/theme-switcher";
import {
  useWorkbenchDisplayPreferences,
} from "@/ui/workbench-display-preferences";
import { VibeButtonSurface, VibeLink, VibeToggle } from "@/ui/vibe/vibe-button";
import { VibeIcon } from "@/ui/vibe/vibe-icon";
import { VibeTooltip } from "@/ui/vibe/vibe-tooltip";
import {
  AssetRefreshAvailabilityProvider,
  type AssetRefreshRegistration,
  useAssetRefreshLifecycle,
} from "@/ui/asset-refresh-provider";

const Assistant = dynamic(() => import("./assistant/workspace").then(module => module.Assistant), { ssr: false });

function isCurrentDestination(pathname: string, href: string) {
  if (href === "/assets" && pathname.startsWith("/asset-sources")) return true;
  return href === "/"
    ? pathname === href
    : pathname === href || pathname.startsWith(`${href}/`);
}

const WorkbenchBrand = memo(function WorkbenchBrand({ onNavigate }: { onNavigate: (href: string) => void }) {
  const navigate = usePortfolioNavigation();
  return (
    <div className="workbench-sidebar__head">
      <VibeLink
        aria-label="返回资产总览"
        prefetch={navigate ? false : undefined}
        onNavigate={event => {
          if (navigate?.("/")) event.preventDefault();
          else onNavigate("/");
        }}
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
          <strong>KanBan</strong>
        </span>
      </VibeLink>
    </div>
  );
});

const WorkbenchDestinationLinks = memo(function WorkbenchDestinationLinks({
  mobile = false,
  tabs = false,
  pendingHref,
  onNavigate,
}: {
  mobile?: boolean;
  tabs?: boolean;
  pendingHref?: string | null;
  onNavigate: (href: string) => void;
}) {
  const pathname = usePathname();
  const navigate = usePortfolioNavigation();

  return (
    <>
      {PRIMARY_DESTINATIONS.map(({ href, icon, label, shortLabel }) => {
        const pending = pendingHref === href && href !== pathname;
        return <VibeLink
          data-portfolio-tab={navigate ? "" : undefined}
          aria-busy={pending || undefined}
          aria-label={label}
          aria-current={
            isCurrentDestination(pathname, href) ? "page" : undefined
          }
          className="workbench-navigation-link"
          href={href}
          key={href}
          prefetch={navigate ? false : undefined}
          onNavigate={event => {
            if (navigate?.(href)) event.preventDefault();
            else onNavigate(href);
          }}
          variant={tabs ? "tab" : "text"}
        >
          <VibeIcon name={icon} className="workbench-navigation-icon" still={pending} />
          <span className="workbench-navigation-link__label">{mobile ? shortLabel : label}</span>
        </VibeLink>;
      })}
    </>
  );
});

function WorkbenchPrivacyToggle() {
  const { showSensitiveInfo, toggleSensitiveInfo } =
    useWorkbenchDisplayPreferences();

  return (
    <VibeTooltip label="隐藏或显示关键信息" side="bottom">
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

function SettingsMenu({ onNavigate }: { onNavigate: (href: string) => void }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const settings = SETTINGS_DESTINATION;
  const current = isCurrentDestination(pathname, settings.href);
  const href = open ? settingsHrefFromLocation(settings.href) : settings.href;
  useEffect(() => setOpen(false), [pathname]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <VibeTooltip label={settings.label} align="end">
        <PopoverTrigger render={
          <VibeButtonSurface className="workbench-tools-trigger" aria-label="设置菜单"
            aria-current={current ? "page" : undefined} variant="text" shape="square">
            <VibeIcon name="settings" />
          </VibeButtonSurface>
        } />
      </VibeTooltip>
      <PopoverContent aria-label="设置与登录" className="workbench-tools-panel"
        align="end" side="bottom" sideOffset={8} collisionPadding={12} keepMounted>
        <VibeLink href={href} variant="text" aria-current={current ? "page" : undefined}
          onClick={() => setOpen(false)}
          onNavigate={event => {
            followSettingsLink(href, event);
            onNavigate(settings.href);
          }}>
          <VibeIcon name={settings.icon} />{settings.label}
        </VibeLink>
        <LogoutButton />
      </PopoverContent>
    </Popover>
  );
}

const WorkbenchUtilities = memo(function WorkbenchUtilities({ refreshEnabled, sources, onNavigate }: {
  sources: AssetRefreshRegistration["sources"] | undefined;
  refreshEnabled: boolean;
  onNavigate: (href: string) => void;
}) {
  return (
    <div className="workbench-utilities" data-testid="workbench-utilities">
      <div className="workbench-utility-group">
        <div className="workbench-utility-group__controls workbench-utility-primary">
          <WorkbenchPrivacyToggle />
          <div className="workbench-command">
            <CommandMenu refreshEnabled={refreshEnabled} sources={sources} />
          </div>
        </div>
      </div>
      <ThemeSwitcher />
      <SettingsMenu onNavigate={onNavigate} />
    </div>
  );
});

export function WorkbenchShell({
  children,
  portfolioToolbar,
  currentDay,
  refreshRegistration,
  refreshEnabled,
}: {
  children: ReactNode;
  portfolioToolbar?: boolean;
  currentDay?: string;
  refreshRegistration?: AssetRefreshRegistration;
  refreshEnabled: boolean;
}) {
  const { register, reload } = useAssetRefreshLifecycle();
  const pathname = usePathname();
  const assistantPage = ["/", "/assets", "/performance", "/asset-sources"].includes(pathname);
  const portfolioPage = portfolioToolbar || assistantPage;
  const [assistantModal, setAssistantModal] = useState(false);
  const [actionSlot, setActionSlot] = useState<HTMLDivElement | null>(null);
  const [desktop, setDesktop] = useState(false);
  useLayoutEffect(() => {
    const query = window.matchMedia("(min-width: 640px)");
    const sync = () => setDesktop(query.matches);
    sync();
    query.addEventListener("change", sync);
    return () => query.removeEventListener("change", sync);
  }, []);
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
        else if (document.visibilityState === "visible") reload({ since: midnight });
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
  }, [currentDay, reload]);

  // App Router 无加载反馈；点击导航后保持该反馈，直到 pathname 真正变化或超时兜底。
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
    <div className="workbench-shell" data-portfolio={portfolioPage || undefined} data-testid="workbench-shell">
      <a className="skip-link" href="#main-content" inert={assistantModal} aria-hidden={assistantModal || undefined}>跳到主要内容</a>
      {assistantPage && <Assistant onModalChange={setAssistantModal} />}
      <aside
        inert={assistantModal} aria-hidden={assistantModal || undefined}
        aria-label="工作台导航与工具"
        className="workbench-sidebar"
        data-testid="workbench-sidebar"
        id="workbench-sidebar"
      >
        <WorkbenchBrand onNavigate={setPendingHref} />
        <nav
          aria-label="工作台主导航"
          className="workbench-navigation workbench-desktop-navigation"
          data-testid="workbench-desktop-navigation"
        >
          <div className="workbench-navigation-links">
            <WorkbenchDestinationLinks
              tabs
              pendingHref={pendingHref}
              onNavigate={setPendingHref}
            />
          </div>
        </nav>
        <div ref={setActionSlot} className="portfolio-actions">
          {desktop && pathname === SETTINGS_DESTINATION.href && <PortfolioActions />}
        </div>
        <WorkbenchUtilities sources={refreshRegistration?.sources} refreshEnabled={refreshEnabled} onNavigate={setPendingHref} />
      </aside>
      <div className="workbench-shell-content" inert={assistantModal} aria-hidden={assistantModal || undefined}>
        <AssetRefreshAvailabilityProvider sources={refreshRegistration?.sources}>
          <WorkbenchActionSlot.Provider value={portfolioPage && desktop ? actionSlot : null}>
            {children}
          </WorkbenchActionSlot.Provider>
        </AssetRefreshAvailabilityProvider>
      </div>
      <nav
        aria-label="工作台主导航"
        inert={assistantModal} aria-hidden={assistantModal || undefined}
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
