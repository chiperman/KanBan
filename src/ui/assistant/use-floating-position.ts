"use client";

import { bindDrag, dragThreshold } from "@ui-sdk/core";
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

export type DockSide = "left" | "right";

export function useFloatingPosition<T extends HTMLElement>(commit: (side: DockSide) => void) {
  const ref = useRef<T>(null);
  const [dragging, setDragging] = useState(false);
  const stop = useRef<(() => void) | null>(null);
  useLayoutEffect(() => () => stop.current?.(), []);

  function onPointerDown(event: PointerEvent<HTMLElement>) {
    const node = ref.current;
    if (!node || !event.isPrimary || event.button !== 0) return;
    stop.current?.();
    const bounds = node.getBoundingClientRect();
    const start = event.clientX;
    let next: DockSide | undefined;
    stop.current = bindDrag(event.currentTarget, event.nativeEvent, {
      threshold: dragThreshold,
      cancelOnEscape: true,
      onStart: () => setDragging(true),
      onMove: ({ x }) => {
        const width = document.documentElement.clientWidth;
        const left = Math.max(0, Math.min(width - bounds.width, bounds.left + x - start));
        node.style.translate = (left - bounds.left) + "px";
        next = left + bounds.width / 2 < width / 2 ? "left" : "right";
      },
      onEnd: (_, canceled) => {
        stop.current = null;
        node.style.removeProperty("translate");
        setDragging(false);
        if (!canceled && next) commit(next);
      },
    });
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (stop.current || event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey) return;
    if (!["ArrowLeft", "ArrowRight", "Home"].includes(event.key)) return;
    event.preventDefault();
    commit(event.key === "ArrowLeft" ? "left" : "right");
  }
  return { ref, dragging, onPointerDown, onKeyDown };
}
