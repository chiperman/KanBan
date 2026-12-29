"use client";

import { createTooltipController, Tooltip, TooltipContent, TooltipTrigger, type TooltipController } from "@ui-sdk/react/tooltip";
import { createContext, useContext, useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from "react";

const HintContext = createContext<TooltipController<string> | null>(null);

export function VibeTooltipProvider({ children }: { children: ReactNode }) {
  const [controller] = useState(() => createTooltipController<string>());
  const labelId = useId();
  const dismissedAt = useRef(0);
  const contentRef = useRef<HTMLDivElement>(null);
  const trigger = useRef<Element | null>(null);
  // 给 SDK 提供视口坐标，避免滚动后的首条提示被浏览器重复加上页面偏移。
  const [anchor] = useState(() => ({
    getBoundingClientRect: () => trigger.current?.getBoundingClientRect() ?? new DOMRect(),
  }));

  useEffect(() => {
    // 触发器在点击后可能卸载。按事件时间丢弃排队的悬停，无需等待旧节点的 pointerleave。
    const dismiss = (event: Event) => {
      if (event.target instanceof Node && contentRef.current?.contains(event.target)) return;
      dismissedAt.current = event.timeStamp;
      if (controller.isOpen()) controller.close();
    };
    window.addEventListener("click", dismiss, true);
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    return () => {
      window.removeEventListener("click", dismiss, true);
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
    };
  }, [controller]);

  function setTrigger(event?: Event) {
    if (!(event?.target instanceof Element)) return false;
    if (event instanceof PointerEvent && event.timeStamp <= dismissedAt.current) return false;
    const element = event.target.closest("[data-vibe-hint]");
    if (!element?.isConnected || element.matches('[aria-haspopup][aria-expanded="true"]')) return false;
    const text = element.querySelector("[data-hint-overflow]");
    if (text && text.scrollWidth <= text.clientWidth) return false;
    trigger.current = element;
    return true;
  }

  return (
    <HintContext.Provider value={controller}>
      {children}
      <Tooltip
        controller={controller}
        delay={400}
        closeOnPress={false}
        type="description"
        onOpenChange={(next, details) => {
          if (!next) trigger.current = null;
          else if (!setTrigger(details.event)) details.cancel();
        }}
        onPayloadChange={(_, details) => {
          // 相邻触发器接管同一条提示时，SDK 只通知内容变化。
          if (controller.isOpen() && !setTrigger(details.event)) {
            details.cancel();
            controller.close();
          }
        }}
      >
        <TooltipContent<string>
          ref={contentRef}
          anchor={anchor}
          aria-labelledby={labelId}
          className="vibe-tooltip__content"
          side="bottom"
          sideOffset={8}
          collisionPadding={8}
        >
          {state => <span id={labelId}>{state.open ? state.payload : null}</span>}
        </TooltipContent>
      </Tooltip>
    </HintContext.Provider>
  );
}

export function VibeTooltip({ children, label }: {
  children: ReactElement<{ children?: ReactNode }>;
  label?: string;
}) {
  const controller = useContext(HintContext);
  if (!label || !controller) return children;
  return (
    <TooltipTrigger data-vibe-hint="" controller={controller} payload={label} render={children}>
      {children.props.children}
    </TooltipTrigger>
  );
}
