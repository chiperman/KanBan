"use client";

import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@ui-sdk/react/command";
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle, DialogTrigger } from "@ui-sdk/react/dialog";
import { useShortcut } from "@ui-sdk/react/shortcuts";
import { useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { WORKBENCH_DESTINATIONS } from "@/ui/workbench-navigation";
import { OWNER_LOCK_EVENT } from "@/shared/session-policy";
import { useAssetRefresh } from "@/ui/asset-refresh-provider";
import { VibeButtonSurface } from "@/ui/vibe/vibe-button";
import { VibeIcon } from "@/ui/vibe/vibe-icon";
import { VibeTooltip } from "@/ui/vibe/vibe-tooltip";

interface NavigationTarget {
  id: string;
  label: string;
}

interface WorkbenchCommand {
  id: string;
  label: string;
  keywords: string;
  action(): void;
}

function navigationTargets(): NavigationTarget[] {
  return [...document.querySelectorAll<HTMLElement>("[data-command-target]")]
    .flatMap((element) => {
      const id = element.dataset.commandTarget;
      const label = element.dataset.commandLabel;
      return id && label ? [{ id, label }] : [];
    });
}

export function CommandMenu({
  refreshEnabled,
}: { refreshEnabled: boolean }) {
  const router = useRouter();
  const refresh = useAssetRefresh();
  const [open, setOpen] = useState(false);
  const [targets, setTargets] = useState<NavigationTarget[]>([]);
  const menuId = useId();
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
    setTargets(navigationTargets());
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

  const commands = useMemo<WorkbenchCommand[]>(() => {
    const navigation = [
      ...[...WORKBENCH_DESTINATIONS, { href: "/settings?view=data", label: "数据与维护" }].map(({ href, label }) => ({
        id: `workbench:${href}`,
        label: `前往${label}`,
        keywords: `${label} 前往 跳转 导航 工作台`,
        action() {
          close(false);
          router.push(href);
        },
      })),
      ...targets.map((target) => ({
        id: `navigate:${target.id}`,
        label: `跳转到 ${target.label}`,
        keywords: `${target.label} 跳转 导航 卡片`,
        action() {
          close(false);
          requestAnimationFrame(() => {
            const element = document.querySelector<HTMLElement>(
              `[data-command-target="${CSS.escape(target.id)}"]`,
            );
            if (!element) return;
            const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
            element.scrollIntoView({
              behavior: reducedMotion ? "auto" : "smooth",
              block: "center",
            });
            element.focus({ preventScroll: true });
            element.dataset.commandHighlight = "true";
            window.setTimeout(() => delete element.dataset.commandHighlight, 900);
          });
        },
      })),
    ];
    const actions: WorkbenchCommand[] = [];
    if (refreshEnabled && refresh.canRefresh) {
      actions.push({
        id: "refresh",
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
      label: "立即锁定敏感内容",
      keywords: "立即 锁定 退出 敏感内容 lock",
      action() {
        close(false);
        window.dispatchEvent(new Event(OWNER_LOCK_EVENT));
      },
    });
    return [...navigation, ...actions];
  }, [refresh, refreshEnabled, router, targets]);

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
              <span className="workbench-control-label">快捷命令</span>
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
        <header className="command-menu-head">
          <DialogTitle className="command-menu-eyebrow">快捷命令</DialogTitle>
          <DialogClose render={<VibeButtonSurface variant="text">关闭</VibeButtonSurface>}>关闭</DialogClose>
        </header>
        <Command
          className="command-menu-command"
          loop
          autoHighlight
          filter={(item, query) =>
            `${item.label} ${item.keywords?.join(" ") ?? ""}`.toLocaleLowerCase("zh-CN")
              .includes(query.trim().toLocaleLowerCase("zh-CN"))
          }
          announcement={(change) => change.type === "results" && change.count > 0 ? `${change.count} 条命令` : null}
        >
          <div className="command-menu-search">
            <label className="vibe-field__label" htmlFor={`${menuId}-search`}>搜索命令</label>
            <CommandInput
              ref={searchRef}
              id={`${menuId}-search`}
              className="vibe-field__input"
              render={<input type="search" />}
              autoComplete="off"
            />
          </div>
          <div className="command-menu-results">
            <CommandList className="command-menu-list" aria-label="命令">
              {commands.map((command) => (
                <CommandItem
                  key={command.id}
                  value={command.id}
                  label={command.label}
                  keywords={[command.keywords]}
                  className="command-menu-item"
                  onSelect={command.action}
                  render={<VibeButtonSurface variant="text" type="button" tabIndex={-1}>{command.label}</VibeButtonSurface>}
                />
              ))}
            </CommandList>
            <CommandEmpty className="command-menu-empty">无匹配命令</CommandEmpty>
          </div>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
