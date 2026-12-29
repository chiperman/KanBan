"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import { VibeButton, VibeButtonSurface, VibeLink } from "../vibe/vibe-button";
import { VibeIcon } from "../vibe/vibe-icon";
import { AssistantFeedback } from "./feedback";
import type { DockSide } from "./use-floating-position";

export function FloatingWindow({ children, close, create, busy, side, settingsHref, model, inboxButton, unread }: {
  inboxButton: ReactNode;
  unread: boolean;
  settingsHref: string;
  model?: string;
  children: ReactNode;
  close(): void;
  create(): void;
  busy: boolean;
  side: DockSide;
}) {
  const panel = useRef<HTMLElement>(null);
  const [menu, setMenu] = useState(false);
  const [closing, setClosing] = useState(false);
  function dismiss() {
    setMenu(false);
    setClosing(true);
  }
  useLayoutEffect(() => {
    const node = panel.current;
    if (!closing || !node) return;
    let canceled = false;
    const transitions = node.getAnimations().map(animation => animation.finished);
    void Promise.allSettled(transitions).then(() => {
      if (!canceled) close();
    });
    return () => { canceled = true; };
  }, [closing, close]);
  return <aside className="assistant-float" data-dock={side} aria-label="资产助手" ref={panel}
    inert={closing} data-closing={closing || undefined}
    onKeyDown={event => {
      if (event.key !== "Escape" || menu || event.nativeEvent.isComposing || event.defaultPrevented) return;
      // 输入框的建议列表在 document 上处理 Esc，浮窗要先让出这次按键。
      if (!(event.target as Element).closest('[aria-haspopup="listbox"][aria-controls]')) dismiss();
    }}>
    <header className="assistant-bar">
      <h2><VibeIcon name="assistant" still />资产助手</h2>
      <div className="assistant-actions">
        <VibeButton type="button" title="新对话" aria-label="新对话" disabled={busy} variant="text" size="compact" shape="square" onClick={create}>
          <VibeIcon name="plus" still />
        </VibeButton>
        <VibeLink href="/conversations" prefetch={false} variant="text" size="compact" shape="square"
          aria-label="展开会话和历史" title="展开会话和历史"><VibeIcon name="fullscreen" still /></VibeLink>
        <Popover open={menu} onOpenChange={setMenu}>
          <PopoverTrigger render={<VibeButtonSurface variant="text" size="compact" shape="square" aria-label="更多操作" title="更多操作">
            <VibeIcon name="more" still />
            {unread && <span className="assistant-dot" aria-hidden="true" />}
          </VibeButtonSurface>} />
          <PopoverContent className="workbench-tools-panel" aria-label="助手菜单" align="end" side="bottom" sideOffset={6}
            collisionPadding={12} onClick={event => { if ((event.target as Element).closest("button,a")) setMenu(false); }}>
            {inboxButton}
            <VibeLink href={settingsHref} title={model} variant="text"><VibeIcon name="settings" still />模型设置</VibeLink>
            <AssistantFeedback />
          </PopoverContent>
        </Popover>
        <VibeButton type="button" title="收起助手" aria-label="收起助手" variant="text" size="compact" shape="square" onClick={dismiss}>
          <VibeIcon name="minus" still />
        </VibeButton>
      </div>
    </header>
    {children}
  </aside>;
}
