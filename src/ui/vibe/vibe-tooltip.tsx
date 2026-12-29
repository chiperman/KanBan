"use client";

import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip";
import { useEffect, useRef, useState, type ReactElement } from "react";

export function VibeTooltip({
  align = "center",
  children,
  disabled = false,
  label,
  side = "bottom",
}: {
  align?: "center" | "end";
  children: ReactElement<{ children?: React.ReactNode }>;
  disabled?: boolean;
  label: string;
  side?: "bottom" | "right" | "left";
}) {
  const [open, setOpen] = useState(false);
  const contentRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!open) return;
    if (disabled) {
      setOpen(false);
      return;
    }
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
  }, [open, disabled]);

  return (
    <span className="vibe-tooltip">
      <Tooltip delay={0} disabled={disabled} open={open && !disabled} onOpenChange={setOpen} type="description">
        <TooltipTrigger render={children}>{children.props.children}</TooltipTrigger>
        <TooltipContent
          ref={(node) => { contentRef.current = node; }}
          render={<span />}
          className="vibe-tooltip__content"
          side={side}
          align={side === "bottom" ? align : "center"}
          sideOffset={8}
          collisionPadding={8}
        >
          {label}
        </TooltipContent>
      </Tooltip>
    </span>
  );
}
