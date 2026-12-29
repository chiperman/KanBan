import { useEffect, useId, useState } from "react";
import { trendRangeBounds } from "@/domain/investment-performance-trend";
import { isCalendarDay } from "@/shared/guards";
import { VibeButton } from "@/ui/vibe/vibe-button";
import { VibeSelect } from "@/ui/vibe/vibe-field";
import type { AssetTrendRange } from "../asset-trend-panel";

export function dateSpan(first: string, last: string) {
  if (first === last) return first;
  const offset = first.slice(0, 4) === last.slice(0, 4) ? 5 : 0;
  return [first, last].map(day => day.slice(offset).replaceAll("-", "/")).join(" – ");
}

type TrendSelection = { day: string; from?: string };

function selectedRange(selection: TrendSelection | undefined, range: AssetTrendRange) {
  if (!selection?.from) return;
  const { from, day } = selection;
  const bounds = trendRangeBounds(range.preset, range.currentDay, range.firstDay, range.customRange);
  if (!bounds || !isCalendarDay(from) || !isCalendarDay(day) ||
      from < bounds.startDay || from >= day || day > bounds.endDay) return;
  return { startDay: from, endDay: day };
}

export function useTrendSelection(days: string[], range: AssetTrendRange & {scope?:string; includesEstimates?:boolean}, defaultPreset: "1m" | "all" = "1m", initial?: TrendSelection) {
  const [selection, setSelection] = useState<typeof initial>(initial);
  const [hoverDay, setHoverDay] = useState<string>();
  const [notice, setNotice] = useState("");
  // 图上保留拖选的自然日，快照和变动只取选区内实际可用的日期。
  const dragRange = selectedRange(selection, range);
  const single = selection && !selection.from && days.includes(selection.day) ? selection.day : undefined;
  const inside = dragRange ? days.filter(day => day >= dragRange.startDay && day <= dragRange.endDay) : [];
  const selectedDay = inside.at(-1) ?? single;
  const from = inside.length >= 2 ? inside[0] : undefined;
  const id = useId();

  function reset() {
    setHoverDay(undefined);
    setSelection(undefined);
    setNotice("");
  }
  // 切账本只重置选点，不重挂图表，保留区间和正在进行的几何过渡。
  const [scope, setScope] = useState(range.scope);
  if (scope !== range.scope) {
    setScope(range.scope);
    reset();
  }
  function latest() {
    reset();
    if (range.customRange) range.onChange(defaultPreset, null);
  }
  function select(day: string) {
    if (!day) return latest();
    if (!days.includes(day)) {
      setNotice(day + (range.includesEstimates ? " 没有可用估值，保留当前选择。" : " 没有完整记录，保留当前选择。"));
      return;
    }
    setHoverDay(undefined);
    setSelection({ day });
    setNotice("");
  }
  function drag(startDay: string, endDay: string) {
    if (range.includesEstimates) {
      const usable = days.filter(day => day >= startDay && day <= endDay);
      if (usable.length < 2) {
        setNotice("区间内不足两个可用日期，请扩大选择范围。");
        return;
      }
      const first = usable[0], last = usable[usable.length - 1];
      setSelection({ from: first, day: last });
      setNotice(first === startDay && last === endDay ? "" : "按区间内首末两个可用日期计算。");
    } else {
      setSelection({ from: startDay, day: endDay });
      setNotice("");
    }
    setHoverDay(undefined);
  }
  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented ||
          Array.from(document.querySelectorAll('[role="dialog"],[role="listbox"],[role="alertdialog"]')).some(node => node.getClientRects().length)) return;
      if (selection || notice) reset();
      else if (range.customRange) range.onChange(defaultPreset, null);
    }
    function outside(event: MouseEvent) {
      if ((!selection && !notice) || !(event.target instanceof Element)) return;
      if (event.target.closest('button,a,input,select,label,table,li,svg,[role="dialog"],[role="listbox"],[role="radio"],[role="combobox"],.snapshot-picker,.asset-trend-panel,.vibe-chart')) return;
      if (event.target.matches("main,section,article,aside,div,header")) reset();
    }
    window.addEventListener("keydown", keydown);
    document.addEventListener("click", outside);
    return () => {
      window.removeEventListener("keydown", keydown);
      document.removeEventListener("click", outside);
    };
  }, [range, selection, notice, defaultPreset]);
  const index = selectedDay ? days.indexOf(selectedDay) : days.length;
  function step(direction: -1 | 1) {
    if (!days.length || index + direction < 0 || index + direction > days.length) return;
    const day = days[index + direction];
    if (day) select(day);
    else reset();
  }
  const controls = (selectedDay || dragRange || (range.customRange && !range.annual)) && <div className="snapshot-picker">
    <VibeButton type="button" variant="text" size="compact" onClick={latest}>回到最新</VibeButton>
    {selectedDay && <>
      <VibeButton type="button" variant="text" size="compact" shape="square" aria-label={range.includesEstimates ? "上一个日期" : "上一条快照"}
        disabled={index === 0} onClick={() => step(-1)}>‹</VibeButton>
      <VibeSelect fieldId={id} label={range.includesEstimates ? "收益分析日期" : "历史资产快照"} hideLabel variant="compact"
        value={selectedDay} onValueChange={select}
        options={days.map(day => ({ label: day, value: day })).reverse()} />
      <VibeButton type="button" variant="text" size="compact" shape="square" aria-label={range.includesEstimates ? "下一个日期" : "下一条快照"}
        disabled={index === days.length - 1} onClick={() => step(1)}>›</VibeButton>
    </>}
  </div>;
  const onChange: AssetTrendRange["onChange"] = (preset, custom) => {
    reset();
    range.onChange(preset, custom);
  };
  return {
    selectedDay, from, dragRange, controls, select, reset, hoverDay, setHoverDay,
    dragLabel: dragRange && dateSpan(dragRange.startDay, dragRange.endDay),
    chart: {
      hoverDay, onStepDay: step, selectedDay: dragRange?.endDay ?? selectedDay,
      selectedFrom: dragRange?.startDay, onSelectDay: select, onSelectRange: drag,
      selectionNotice: notice,
      range: { ...range, onChange },
    },
  };
}
