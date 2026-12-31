import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { TrendBounds } from "./layout";
import { FUNDING_AXIS_HEIGHT, type AssetTrendChartProps } from "./shared";

type Hit = { index: number; x: number; y: number; touch?: boolean };

export function useTrendInteraction(
  days: string[],
  bounds: TrendBounds | null,
  { fundingOnAxis, onStepDay, onToggleExpand, onHoverDay, onSelectDay, onSelectRange, selectedDay }: AssetTrendChartProps,
) {
  // 方向键按业务可选日移动，可能跳过缺失记录。由实际选中日决定提示位置。
  const [cursor, setCursor] = useState<Hit | "selected" | null>(null);
  const hit = cursor === "selected" ? keyPoint(days.indexOf(selectedDay ?? "")) : cursor;
  const drag = useRef<number | null>(null);
  const [preview, setPreview] = useState<[number, number] | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), [days]);

  function locate(event: PointerEvent<HTMLDivElement>): Hit | null {
    if (!bounds) return null;
    const host = event.currentTarget;
    const rect = host.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const x = (event.clientX - rect.left) * host.clientWidth / rect.width;
    const y = (event.clientY - rect.top) * host.clientHeight / rect.height;
    const end = bounds.bottom + (fundingOnAxis ? FUNDING_AXIS_HEIGHT : 0);
    if (x < bounds.left || x > bounds.right || y < bounds.top || y > end) return null;
    const index = Math.round((x - bounds.left) / (bounds.right - bounds.left) * (days.length - 1));
    return { index, x, y, touch: event.pointerType === "touch" };
  }

  function hover(point: Hit | null) {
    setCursor(point);
    onHoverDay?.(point ? days[point.index] : undefined);
  }

  function leave() {
    hover(null);
    drag.current = null;
    setPreview(null);
  }

  function keyPoint(index: number): Hit | null {
    return bounds && index >= 0 ? { index, x: bounds.x(index), y: bounds.top } : null;
  }

  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") return leave();
    if (event.altKey || event.metaKey || event.ctrlKey ||
      (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
    event.preventDefault();
    event.stopPropagation();
    const direction = event.key === "ArrowLeft" ? -1 : 1;
    if (onStepDay) {
      onHoverDay?.();
      setCursor("selected");
      onStepDay(direction);
    } else {
      const next = Math.max(0, Math.min(days.length - 1, (hit?.index ?? 0) + direction));
      setCursor(keyPoint(next));
    }
  }

  return {
    hit: hit && days[hit.index] ? hit : null,
    preview,
    handlers: {
      onKeyDownCapture: keyDown,
      onFocus: () => { if (!hit) setCursor(keyPoint(Math.max(0, days.indexOf(selectedDay ?? "")))); },
      onBlur: leave,
      onPointerCancel: leave,
      // 关闭展开图或选点引起的布局变化也会触发指针进出。等指针真正移动或按下再接管键盘选点。
      onPointerEnter(event: PointerEvent<HTMLDivElement>) {
        if (event.pointerType === "mouse" && cursor !== "selected") setCursor(locate(event));
      },
      onPointerLeave(event: PointerEvent<HTMLDivElement>) {
        if (event.pointerType !== "touch" && cursor !== "selected") leave();
      },
      onPointerDown(event: PointerEvent<HTMLDivElement>) {
        if (!event.isPrimary) return leave();
        if (event.button !== 0) return;
        const point = locate(event);
        drag.current = point?.index ?? null;
        hover(point);
      },
      onPointerMove(event: PointerEvent<HTMLDivElement>) {
        if (!event.isPrimary) return;
        const point = locate(event);
        hover(point);
        const start = drag.current;
        if (start !== null && point && onSelectRange) {
          setPreview(pair => pair?.[1] === point.index ? pair : [start, point.index]);
        }
      },
      onPointerUp(event: PointerEvent<HTMLDivElement>) {
        if (!event.isPrimary || event.button !== 0) return;
        const start = drag.current;
        const end = locate(event)?.index;
        drag.current = null;
        setPreview(null);
        if (start === null || end === undefined) return;
        clearTimeout(timer.current);
        if (start === end) timer.current = setTimeout(() => onSelectDay?.(days[start], event.pointerType === "touch"), 250);
        else onSelectRange?.(days[Math.min(start, end)], days[Math.max(start, end)]);
      },
      onDoubleClick() {
        clearTimeout(timer.current);
        onToggleExpand?.();
      },
    },
  };
}
