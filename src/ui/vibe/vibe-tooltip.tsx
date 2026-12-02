"use client";

import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip";
import { useEffect, useRef, useState, type ReactElement } from "react";

export function VibeTooltip({
  align = "center",
  children,
  label,
  side = "bottom",
}: {
  align?: "center" | "end";
  children: ReactElement<{ children?: React.ReactNode }>;
  label: string;
  side?: "bottom" | "right";
}) {
  const [open, setOpen] = useState(false);
  const contentRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!open) return;
    const dismiss = () => setOpen(false);
    const dismissOnScroll = (event: Event) => {
      if (event.target instanceof Node && contentRef.current?.contains(event.target)) return;
      dismiss();
    };
    window.addEventListener("scroll", dismissOnScroll, true);
    window.addEventListener("resize", dismiss);
    return () => {
      window.removeEventListener("scroll", dismissOnScroll, true);
      window.removeEventListener("resize", dismiss);
    };
  }, [open]);

  return (
    <span className="vibe-tooltip">
      <Tooltip delay={0} open={open} onOpenChange={setOpen} type="description">
        <TooltipTrigger render={children}>{children.props.children}</TooltipTrigger>
        <TooltipContent
          ref={(node) => { contentRef.current = node; }}
          render={<span />}
          className="vibe-tooltip__content"
          side={side}
          align={side === "right" ? "center" : align}
          sideOffset={8}
          collisionPadding={8}
        >
          {label}
        </TooltipContent>
      </Tooltip>
    </span>
  );
}
