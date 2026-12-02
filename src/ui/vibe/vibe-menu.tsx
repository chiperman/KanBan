"use client";

import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu";
import { useRef } from "react";

import { restoreFocusAfterOutsidePress } from "@/ui/vibe/restore-focus-after-outside-press";
import { VibeButtonSurface } from "@/ui/vibe/vibe-button";

export interface VibeMenuItem {
  key: string;
  label: string;
  tone?: "default" | "danger";
  onSelect(): void;
}

export function VibeMenu({
  items,
  label,
  triggerLabel = "更多操作",
  triggerVariant = "text",
}: {
  items: VibeMenuItem[];
  label: string;
  triggerLabel?: string;
  triggerVariant?: "primary" | "outline" | "text";
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);

  return (
    <div className="vibe-menu">
      <Menu modal={false} loop onOpenChange={(open, details) => {
        if (!open && details.reason === "outside-press") restoreFocusAfterOutsidePress(triggerRef.current);
      }}>
        <MenuTrigger
          ref={triggerRef}
          aria-label={label}
          className="vibe-menu__trigger"
          render={<VibeButtonSurface variant={triggerVariant}>{triggerLabel}</VibeButtonSurface>}
        >
          {triggerLabel}
        </MenuTrigger>
        <MenuContent className="vibe-menu__panel" aria-label={label} align="end" sideOffset={4} collisionPadding={12}>
          {items.map((item) => (
            <MenuItem
              key={item.key}
              value={item.key}
              className={`vibe-menu__item${item.tone === "danger" ? " vibe-menu__item--danger" : ""}`}
              onSelect={item.onSelect}
            >
              {item.label}
            </MenuItem>
          ))}
        </MenuContent>
      </Menu>
    </div>
  );
}
