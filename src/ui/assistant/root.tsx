"use client";

import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { useInboxStatus } from "./inbox-status";
import { OWNER_LOCK_EVENT } from "@/shared/session-policy";
import { VibeButton } from "../vibe/vibe-button";
import { VibeIcon } from "../vibe/vibe-icon";
import { VibeTooltip } from "../vibe/vibe-tooltip";
import { useFloatingPosition, type DockSide } from "./use-floating-position";

const Workspace = dynamic(() => import("./workspace").then(module => module.AssistantWorkspace), { ssr: false });

const launcherKey = "pad-assistant-dock";

type Host = {
  side: DockSide;
  dock(next: DockSide): void;
  attach(node: HTMLDivElement | null): void;
  unread: number;
  open: boolean;
  show(): void;
  desktop: boolean;
};
const AssistantContext = createContext<Host | null>(null);

// 只在已鉴权的工作台挂载显示位置。切换路由不会销毁正在流式接收的会话。
export function AssistantRoot({ children }: { children: ReactNode }) {
  const [target, attach] = useState<HTMLDivElement | null>(null);
  const [desktop, setDesktop] = useState(false);
  const [side, setSide] = useState<DockSide>("right");
  const [opened, setOpened] = useState(false);
  const [active, setActive] = useState(false);
  const [returnTo, setReturnTo] = useState("/");
  const pathname = usePathname();
  const history = !!target?.hasAttribute("data-history");
  const unread = useInboxStatus(!!target && desktop);

  function dock(next: DockSide) {
    setSide(next);
    try { localStorage.setItem(launcherKey, next); }
    catch { /* 浏览器限制存储时保留本次选择。 */ }
  }

  useEffect(() => {
    const display = window.matchMedia("(min-width: 1024px)");
    const change = () => setDesktop(display.matches);
    const reset = () => { setOpened(false); setActive(false); setReturnTo("/"); };
    try { if (localStorage.getItem(launcherKey) === "left") setSide("left"); }
    catch { /* 默认在右下角。 */ }
    change();
    display.addEventListener("change", change);
    window.addEventListener(OWNER_LOCK_EVENT, reset);
    return () => {
      display.removeEventListener("change", change);
      window.removeEventListener(OWNER_LOCK_EVENT, reset);
    };
  }, []);
  useEffect(() => {
    if (history) setActive(true);
    if (target && ["/", "/assets", "/performance"].includes(pathname)) setReturnTo(pathname);
  }, [target, history, pathname]);
  return <AssistantContext.Provider value={{ attach, desktop, unread, side, dock, open: opened, show: () => { setActive(true); setOpened(true); } }}>
    {children}
    {active && <Workspace side={side} unread={unread} target={history || opened ? target : null} history={history} returnTo={returnTo} setOpen={setOpened} />}
  </AssistantContext.Provider>;
}

function AssistantLauncher({ host, buttonRef }: { host: Host; buttonRef: Ref<HTMLButtonElement> }) {
  const launcher = useFloatingPosition<HTMLDivElement>(host.dock);
  return <div className="assistant-launcher" data-dock={host.side} ref={launcher.ref}>
    <VibeTooltip side={host.side === "left" ? "right" : "left"} label="资产助手" disabled={launcher.dragging}>
      <VibeButton ref={buttonRef} type="button" variant="outline" shape="circle" data-movable=""
        aria-label="打开资产助手" aria-description="拖动或用左右方向键切换停靠位置"
        onPointerDown={launcher.onPointerDown} onKeyDown={launcher.onKeyDown} onClick={host.show}>
        <VibeIcon name="assistant" />
        {host.unread>0 && <span className="assistant-dot" aria-hidden="true"/>}
      </VibeButton>
    </VibeTooltip>
  </div>;
}

export function AssistantOutlet({ history = false }: { history?: boolean }) {
  const host = useContext(AssistantContext);
  const launcher = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !host?.open) launcher.current?.focus({ preventScroll: true });
    wasOpen.current = !!host?.open;
  }, [host?.open]);
  if (!host?.desktop) return history ? <p className="slim-empty">请在桌面宽度下使用资产助手。</p> : null;
  return <>
    {!history && !host.open && <AssistantLauncher host={host} buttonRef={launcher} />}
    <div className={history ? "assistant-history-host" : "assistant-float-host"}
      ref={host.attach} data-history={history ? "" : undefined} />
  </>;
}
