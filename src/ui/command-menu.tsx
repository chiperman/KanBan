"use client";

import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@ui-sdk/react/command";
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle, DialogTrigger } from "@ui-sdk/react/dialog";
import { useShortcut } from "@ui-sdk/react/shortcuts";
import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { usePortfolioNavigation } from "./portfolio-navigation-context";
import { useTzzbSource } from "./tzzb-display";
import { portfolioReturn } from "./portfolio-navigation";
import { revisitAnchoredSettings, settingsHref, QUICK_COMMANDS, COMMAND_SHORTCUTS, WORKBENCH_DESTINATIONS } from "@/ui/workbench-navigation";
import { OWNER_LOCK_EVENT } from "@/shared/session-policy";
import { useWorkbenchDisplayPreferences } from "@/ui/workbench-display-preferences";
import { type AssetRefreshRegistration, useAssetRefresh } from "@/ui/asset-refresh-provider";
import { VibeButtonSurface } from "@/ui/vibe/vibe-button";
import { VibeIcon, type VibeIconName } from "@/ui/vibe/vibe-icon";
import { VibeTooltip } from "@/ui/vibe/vibe-tooltip";

interface WorkbenchCommand {
  id: string;
  label: string;
  keywords: string;
  icon: VibeIconName;
  action(): void;
}

function commandHref(href: string) {
  const destination = new URL(href, window.location.origin);
  if (destination.pathname === "/settings" && window.location.pathname === "/settings") {
    return settingsHref(href, portfolioReturn(new URLSearchParams(window.location.search).get("from"), "/"));
  }
  if (destination.pathname !== "/performance" || window.location.pathname !== destination.pathname) return href;
  const params = new URLSearchParams(window.location.search);
  for (const key of ["book"]) {
    const value = params.get(key);
    if (value) destination.searchParams.set(key, value);
  }
  return destination.pathname + destination.search;
}

export function CommandMenu({
  refreshEnabled, sources,
}: { refreshEnabled: boolean; sources?: AssetRefreshRegistration["sources"] }) {
  const router = useRouter();
  const navigate = usePortfolioNavigation();
  const refresh = useAssetRefresh();
  const tzzb = useTzzbSource();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const { showSensitiveInfo, toggleSensitiveInfo } = useWorkbenchDisplayPreferences();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const invokerRef = useRef<HTMLElement | null>(null);
  const returnFocusRef = useRef(true);

  function close(returnFocus = true) {
    returnFocusRef.current = returnFocus;
    setOpen(false);
  }

  function show(invoker = document.activeElement) {
    invokerRef.current = invoker instanceof HTMLElement ? invoker : null;
    returnFocusRef.current = true;
    setQuery("");
    setOpen(true);
  }

  function toggleShortcut(event: KeyboardEvent) {
    if (event.isComposing || event.repeat) return;
    if (open) close();
    else show();
  }

  const shortcutOptions = {
    allowInInput: true,
    layer: open ? contentRef : undefined,
    description: "快捷命令",
  };
  useShortcut("meta+k", toggleShortcut, shortcutOptions);
  useShortcut("ctrl+k", toggleShortcut, shortcutOptions);

  const groups = useMemo(() => {
    function link(destination: { href: string; label: string; keywords: string; icon?: VibeIconName }): WorkbenchCommand {
      const { href, label, keywords } = destination;
      return {
        id: `workbench:${href}`,
        label,
        icon: destination.icon ?? "arrow-right",
        keywords: `前往${label} ${keywords} 跳转 导航 工作台`,
        action() {
          close(false);
          const target = commandHref(href);
          if (target.startsWith(window.location.pathname + window.location.search + "#") || revisitAnchoredSettings(target)) {
            window.location.assign(target);
          } else if (!navigate?.(target)) {
            router.push(target);
          }
        },
      };
    }
    const quick = { label: "常用操作", items: QUICK_COMMANDS.map(link) };
    const search = query.trim().toLowerCase();
    if (!search || !open) return [quick];
    const accounts: WorkbenchCommand[] = [];
    const holdings = new Set<string>();
    if (showSensitiveInfo) {
      for (const source of sources ?? []) {
        if (tzzb && tzzb.id === source.id) {
          // Keep security names and codes out of the address bar. A hit takes
          // the owner straight to this account's live holdings.
          accounts.push(link({
            href: "/assets?source=" + encodeURIComponent(source.id),
            label: tzzb.displayName, icon: "holdings",
            keywords: ["来源 账户 证券 A股 华林", ...tzzb.tzzb.holdings.map(row => row.code + " " + (row.name ?? ""))].join(" "),
          }));
          continue;
        }
        if (source.displayName) accounts.push(link({
          href: "/assets?source=" + encodeURIComponent(source.id),
          label: source.displayName, keywords: "来源 账户", icon: "holdings",
        }));
        for (const item of source.holdings ?? []) {
          if (item.toLowerCase().includes(search)) holdings.add(item);
        }
      }
    }
    const actions: WorkbenchCommand[] = [{
      id: "privacy",
      icon: showSensitiveInfo ? "eye-off" : "eye",
      label: showSensitiveInfo ? "隐藏关键信息" : "显示关键信息",
      keywords: "隐私 金额 遮罩",
      action() {
        close();
        toggleSensitiveInfo();
      },
    }];
    if (refreshEnabled && refresh.canRefresh) {
      actions.push({
        id: "refresh",
        icon: "refresh",
        label: "立即刷新资产",
        keywords: "立即 刷新 同步 资产 refresh",
        action() {
          close();
          void refresh.request({ reason: "manual-global" });
        },
      });
    }
    actions.push({
      id: "lock",
      icon: "lock",
      label: "退出登录",
      keywords: "立即 锁定 退出 敏感内容 lock",
      action() {
        close(false);
        window.dispatchEvent(new Event(OWNER_LOCK_EVENT));
      },
    });
    return [
      quick,
      { label: "账户", items: accounts },
      { label: "持仓", items: [...holdings].slice(0, 20).map(label => link({
        href: "/assets?query=" + encodeURIComponent(label.trim()),
        label, keywords: "持仓", icon: "performance",
      })) },
      { label: "主导航", items: WORKBENCH_DESTINATIONS.map(link) },
      { label: "显示与会话", items: actions },
      { label: "页面快捷入口", items: COMMAND_SHORTCUTS.map(link) },
    ];
  }, [open, query, sources, tzzb, refresh, refreshEnabled, router, navigate, showSensitiveInfo, toggleSensitiveInfo]);

  return (
    <Dialog open={open} onOpenChange={(next) => next ? show(triggerRef.current) : close()}>
      <VibeTooltip label="快捷命令 · ⌘K / Ctrl K" side="right">
        <DialogTrigger
          ref={triggerRef}
          className="command-menu-trigger"
          aria-label="打开快捷命令"
          aria-keyshortcuts="Meta+K Control+K"
          render={
            <VibeButtonSurface variant="outline">
              <VibeIcon name="search" />
              <span className="workbench-control-label">搜索</span>
              <kbd>⌘K</kbd>
            </VibeButtonSurface>
          }
        />
      </VibeTooltip>
      <DialogBackdrop className="command-menu-backdrop" />
      <DialogContent
        ref={contentRef}
        className="command-menu-panel"
        data-vibe-component="command-menu"
        data-vibe-surface="command-panel"
        initialFocus={() => searchRef.current}
        onKeyDownCapture={(event) => {
          if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
          // 命令搜索默认先清空查询，工作台的 Esc 直接关闭面板。
          event.preventDefault();
          event.stopPropagation();
          close();
        }}
        finalFocus={() => {
          if (!returnFocusRef.current) return null;
          const invoker = invokerRef.current;
          return invoker?.isConnected && !invoker.matches(":disabled") ? invoker : triggerRef.current;
        }}
      >
        <DialogTitle className="command-menu-title">快捷命令</DialogTitle>
        <Command
          className="command-menu-command"
          query={query}
          onQueryChange={setQuery}
          loop
          autoHighlight
          filter={(item, query) => {
            const text = `${item.label} ${item.keywords?.join(" ") ?? ""}`.toLocaleLowerCase("zh-CN");
            return query.trim().toLocaleLowerCase("zh-CN").split(/\s+/).every(word => text.includes(word));
          }}
          announcement={(change) => change.type === "results" && change.count > 0 ? `${change.count} 条命令` : null}
        >
          <div className="command-menu-search">
            <VibeIcon name="search" />
            <CommandInput
              ref={searchRef}
              aria-label="搜索命令"
              placeholder={showSensitiveInfo ? "搜索账户、持仓或操作" : "搜索页面或操作"}
              className="vibe-field__input"
              render={<input type="search" />}
              autoComplete="off"
            />
            <DialogClose render={<VibeButtonSurface variant="text">关闭</VibeButtonSurface>} />
          </div>
          <div className="command-menu-results">
            <CommandList className="command-menu-list" aria-label="命令">
              {groups.filter(group => group.items.length).map(group => (
                <CommandGroup key={group.label} aria-label={group.label} className="command-menu-group">
                  {group.items.map(command => (
                    <CommandItem
                      key={command.id}
                      value={command.id}
                      label={command.label}
                      keywords={[command.keywords]}
                      className="command-menu-item"
                      onSelect={command.action}
                      render={
                        <VibeButtonSurface variant="text" type="button" tabIndex={-1}>
                          <VibeIcon name={command.icon} />
                          {command.label}
                        </VibeButtonSurface>
                      }
                    />
                  ))}
                </CommandGroup>
              ))}
            </CommandList>
            <CommandEmpty className="command-menu-empty">无匹配命令</CommandEmpty>
          </div>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
