import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { TrendBounds } from "./layout";
import type { AssetTrendChartProps } from "./shared";

type Cursor = { day: string; y?: number; touch?: boolean };

export function useTrendInteraction(
  days: string[],
  bounds: TrendBounds | null,
  { onStepDay, onToggleExpand, onHoverDay, onSelectDay, onSelectRange, selectedDay }: AssetTrendChartProps,
) {
  // 方向键按业务可选日移动，可能跳过缺失记录。由实际选中日决定提示位置。
  const scope = `${days[0]}/${days.at(-1)}/${days.length}`;
  const [cursor, setCursor] = useState<Cursor | "selected" | null>(null);
  const [preview, setPreview] = useState<[number, number] | null>(null);
  const [previousScope, setPreviousScope] = useState(scope);
  if (scope !== previousScope) {
    setPreviousScope(scope);
    setCursor(null);
    setPreview(null);
  }
  const current = cursor === "selected" ? keyPoint(days.indexOf(selectedDay ?? "")) : cursor;
  const index = current ? days.indexOf(current.day) : -1;
  const hit = bounds && current && index >= 0
    ? { index, x: bounds.x(index), y: current.y ?? bounds.top, touch: current.touch } : null;
  const drag = useRef<{ scope: string; index: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => {
    clearTimeout(timer.current);
    drag.current = null;
  }, [scope]);

  function locate(event: PointerEvent<HTMLDivElement>) {
    if (!bounds) return null;
    const host = event.currentTarget;
    const rect = host.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const x = (event.clientX - rect.left) * host.clientWidth / rect.width;
    const y = (event.clientY - rect.top) * host.clientHeight / rect.height;
    if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return null;
    const index = Math.round((x - bounds.left) / (bounds.right - bounds.left) * (days.length - 1));
    return { index, day: days[index], y, touch: event.pointerType === "touch" };
  }

  function hover(point: Cursor | null) {
    setCursor(point);
    onHoverDay?.(point?.day);
  }

  function leave() {
    hover(null);
    drag.current = null;
    setPreview(null);
  }

  function keyPoint(index: number): Cursor | null {
    return days[index] ? { day: days[index] } : null;
  }

  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") return leave();
    if (event.target instanceof HTMLButtonElement) return;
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
    hit,
    hoverFunding(day?: string) {
      drag.current = null;
      setPreview(null);
      hover(day ? { day, y: bounds?.bottom } : null);
    },
    preview,
    handlers: {
      onKeyDownCapture: keyDown,
      onFocus: () => { if (!hit) setCursor(keyPoint(Math.max(0, days.indexOf(selectedDay ?? "")))); },
      onBlur: leave,
      onPointerCancel: leave,
      // 关闭展开图或选点引起的布局变化也会触发指针进出。等指针真正移动或按下再接管键盘选点。
      onPointerEnter(event: PointerEvent<HTMLDivElement>) {
        if (event.pointerType === "mouse" && cursor !== "selected") hover(locate(event));
      },
      onPointerLeave(event: PointerEvent<HTMLDivElement>) {
        if (event.pointerType !== "touch" && cursor !== "selected") leave();
      },
      onPointerDown(event: PointerEvent<HTMLDivElement>) {
        if (!event.isPrimary) return leave();
        if (event.button !== 0) return;
        const point = locate(event);
        drag.current = point ? { scope, index: point.index } : null;
        hover(point);
      },
      onPointerMove(event: PointerEvent<HTMLDivElement>) {
        if (!event.isPrimary) return;
        const point = locate(event);
        hover(point);
        const start = drag.current;
        if (start?.scope === scope && point && onSelectRange) {
          setPreview(last => last?.[1] === point.index ? last : [start.index, point.index]);
        }
      },
      onPointerUp(event: PointerEvent<HTMLDivElement>) {
        if (!event.isPrimary || event.button !== 0) return;
        const start = drag.current;
        const end = locate(event)?.index;
        drag.current = null;
        setPreview(null);
        if (start?.scope !== scope || end === undefined) return;
        clearTimeout(timer.current);
        if (start.index === end) timer.current = setTimeout(() => onSelectDay?.(days[end], event.pointerType === "touch"), 250);
        else onSelectRange?.(days[Math.min(start.index, end)], days[Math.max(start.index, end)]);
      },
      onDoubleClick() {
        clearTimeout(timer.current);
        onToggleExpand?.();
      },
    },
  };
}
