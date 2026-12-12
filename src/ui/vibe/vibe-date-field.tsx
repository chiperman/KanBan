"use client";

import { Button } from "@ui-sdk/react/button";
import { Calendar } from "@ui-sdk/react/calendar";
import {
  CalendarDay,
  CalendarGrid,
  CalendarHeading,
  CalendarNext,
  CalendarPrevious,
  CalendarWeekday,
  CalendarWeekdays,
  CalendarWeeks,
  createDatePickerController,
  DatePicker,
  DatePickerContent,
  DatePickerInput,
  DatePickerPreset,
  DatePickerTrigger,
} from "@ui-sdk/react/date-picker";
import { useRef, useState, type KeyboardEvent } from "react";

import { formatShanghaiDateTime } from "@/ui/shanghai-date-time";
import { restoreFocusAfterOutsidePress } from "@/ui/vibe/restore-focus-after-outside-press";
import { useCloseOnFieldDisabled } from "@/ui/vibe/use-close-on-field-disabled";
import { useNarrowViewport } from "@/ui/vibe/use-narrow-viewport";
import { VibeButtonSurface } from "@/ui/vibe/vibe-button";
import { VibeSelect } from "@/ui/vibe/vibe-field";
import { VibeIcon } from "@/ui/vibe/vibe-icon";

const calendarSettings = {
  locale: "zh-CN",
  timeZone: "Asia/Shanghai",
  weekStartsOn: 0,
  weekdayFormat: "narrow",
  showOutsideDays: false,
} as const;

function CalendarNavigation({ clear }: { clear?: () => void }) {
  return (
    <div className="vibe-date-field__head-actions">
      {clear ? <Button type="button" className="vibe-date-field__clear" onClick={clear}>清空</Button> : null}
      <CalendarPrevious className="vibe-date-field__month-button is-previous" aria-label="上个月"><span /></CalendarPrevious>
      <CalendarNext className="vibe-date-field__month-button is-next" aria-label="下个月"><span /></CalendarNext>
    </div>
  );
}

function CalendarMonthControls({ fieldId, month, min, max, onMonthChange }: {
  fieldId: string;
  month: string;
  min?: string;
  max: string;
  onMonthChange(month: string): void;
}) {
  const [year, monthOfYear] = month.split("-");
  const minMonth = min?.slice(0, 7);
  const maxMonth = max.slice(0, 7);
  const firstYear = minMonth ? Number(minMonth.slice(0, 4)) : Math.min(1900, Number(year));
  const lastYear = Number(maxMonth.slice(0, 4));
  const years = Array.from({ length: lastYear - firstYear + 1 }, (_, index) => {
    const value = String(firstYear + index).padStart(4, "0");
    return { value, label: `${value}年` };
  });
  const months = Array.from({ length: 12 }, (_, index) => {
    const value = String(index + 1).padStart(2, "0");
    const optionMonth = `${year}-${value}`;
    return {
      value,
      label: `${index + 1}月`,
      disabled: optionMonth > maxMonth || (minMonth !== undefined && optionMonth < minMonth),
    };
  });

  function chooseYear(nextYear: string) {
    const nextMonth = `${nextYear}-${monthOfYear}`;
    onMonthChange(nextMonth > maxMonth ? maxMonth : minMonth && nextMonth < minMonth ? minMonth : nextMonth);
  }

  return (
    <div className="vibe-date-field__month-controls">
      <VibeSelect variant="compact" hideLabel fieldId={`${fieldId}-year`} label="年份" options={years} value={year} onValueChange={chooseYear} />
      <VibeSelect variant="compact" hideLabel fieldId={`${fieldId}-month`} label="月份" options={months} value={monthOfYear} onValueChange={(next) => onMonthChange(`${year}-${next}`)} />
    </div>
  );
}

function DateGrid() {
  return (
    <CalendarGrid>
      <CalendarWeekdays>
        {(index) => <CalendarWeekday index={index} />}
      </CalendarWeekdays>
      <CalendarWeeks>
        {(cell) => (
          <CalendarDay value={cell.date} className="vibe-date-field__day">
            <span>{Number(cell.date.slice(-2))}</span>
          </CalendarDay>
        )}
      </CalendarWeeks>
    </CalendarGrid>
  );
}

export function VibeDateField({
  clearable = false,
  disabled = false,
  fieldId,
  label,
  max,
  min,
  onValueChange,
  value,
}: {
  clearable?: boolean;
  disabled?: boolean;
  fieldId: string;
  label: string;
  max: string;
  min?: string;
  onValueChange(value: string): void;
  value: string;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const today = formatShanghaiDateTime(new Date()).slice(0, 10);
  const openingDay = value || (today > max ? max : min && today < min ? min : today);
  const [month, setMonth] = useState(openingDay.slice(0, 7));
  const errorId = `${fieldId}-error`;

  useCloseOnFieldDisabled(triggerRef, open, setOpen);

  return (
    <DatePicker
      {...calendarSettings}
      className="vibe-date-field"
      data-vibe-component="calendar"
      disabled={disabled}
      max={max}
      min={min}
      month={month}
      onMonthChange={setMonth}
      open={open && !disabled}
      required={!clearable}
      today={today}
      value={value || null}
      onOpenChange={(next, details) => {
        setOpen(next);
        if (!next && details.reason === "outside-press") restoreFocusAfterOutsidePress(triggerRef.current);
      }}
      onValueChange={(next) => {
        if (triggerRef.current?.matches(":disabled")) return;
        if (typeof next === "string") onValueChange(next);
        else if (next === null) onValueChange("");
      }}
    >
      <label className="vibe-field__label" htmlFor={fieldId}>{label}</label>
      <DatePickerInput
        id={fieldId}
        className="vibe-date-field__trigger vibe-date-field__input"
        placeholder="YYYY/MM/DD"
        render={(props, { invalid }) => (
          <>
            <span className="vibe-date-field__input-shell vibe-date-field__input-shell--with-button">
              <input
                {...props}
                required={!clearable}
                aria-describedby={invalid ? errorId : undefined}
                onKeyDown={(event) => {
                  props.onKeyDown?.(event);
                  if (event.key === "Enter" && !event.nativeEvent.isComposing) event.preventDefault();
                }}
              />
              <DatePickerTrigger ref={triggerRef} className="vibe-date-field__calendar-button" aria-label={`选择${label}`}>
                <VibeIcon name="calendar" className="vibe-date-field__calendar-icon" still={disabled} />
              </DatePickerTrigger>
            </span>
            {invalid ? <p className="vibe-date-field__error" id={errorId} role="alert">请输入可选日期，格式为 YYYY/MM/DD。</p> : null}
          </>
        )}
      />
      <DatePickerContent
        className="vibe-date-field__calendar"
        aria-label={`${label}日历`}
        anchor={`#${fieldId}`}
        align="start"
        sideOffset={8}
        collisionPadding={12}
      >
        <div className="vibe-date-field__calendar-head">
          <CalendarMonthControls fieldId={fieldId} month={month} min={min} max={max} onMonthChange={setMonth} />
          <CalendarNavigation clear={clearable && value ? () => {
            if (!triggerRef.current?.matches(":disabled")) onValueChange("");
            setOpen(false);
          } : undefined} />
        </div>
        <CalendarHeading className="vibe-date-field__sr-only" />
        <DateGrid />
      </DatePickerContent>
    </DatePicker>
  );
}

export function VibeDateRangeField({ fieldId, max, presets, value, onValueChange }: {
  presets: { label: string; value: [string, string] }[];
  fieldId: string;
  max: string;
  value: [startDay: string, endDay: string];
  onValueChange(value: [startDay: string, endDay: string]): void;
}) {
  const narrow = useNarrowViewport();
  const [controller] = useState(createDatePickerController);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const inlineOpen = narrow && calendarOpen;
  const [activeField, setActiveField] = useState<"start" | "end">("start");
  const [month, setMonth] = useState((value[0] || max).slice(0, 7));
  const clickedInput = useRef<HTMLInputElement | null>(null);
  const openingFromInput = useRef(false);
  const startId = `${fieldId}-start`;
  const endId = `${fieldId}-end`;
  const activeId = activeField === "start" ? startId : endId;
  const hintId = `${fieldId}-hint`;
  const calendarId = `${fieldId}-calendar`;

  function openFromInput(input: HTMLInputElement, day: string) {
    if (!calendarOpen || clickedInput.current !== input) setMonth((day || max).slice(0, 7));
    clickedInput.current = input;
    if (narrow) setCalendarOpen(true);
    else if (!calendarOpen) {
      openingFromInput.current = true;
      controller.setOpen(true);
    }
  }

  function closeInlineCalendar() {
    setCalendarOpen(false);
    document.getElementById(activeId)?.focus({ preventScroll: true });
  }

  function handleInlineEscape(event: KeyboardEvent<HTMLDivElement>) {
    if (!narrow || !inlineOpen || event.key !== "Escape" || event.nativeEvent.isComposing) return;
    if (event.currentTarget.querySelector('[data-slot="select-trigger"][aria-expanded="true"]')) return;
    event.preventDefault();
    event.stopPropagation();
    closeInlineCalendar();
  }

  const calendar = <>
    <div className="vibe-date-field__calendar-head">
      <CalendarMonthControls fieldId={fieldId} month={month} max={max} onMonthChange={setMonth} />
      <CalendarNavigation />
    </div>
    <CalendarHeading className="vibe-date-field__sr-only" />
    <DateGrid />
    <p className="vibe-date-field__calendar-hint">先点开始日期，再点结束日期。</p>
  </>;

  return (
    <DatePicker
      {...calendarSettings}
      mode="range"
      required
      max={max}
      value={value}
      month={month}
      open={!narrow && calendarOpen}
      onMonthChange={(next, details) => {
        // SDK 在区间日历打开时按起始日定位。由输入框打开时，保留该字段对应的月份。
        if (openingFromInput.current && details.reason === "imperative") details.cancel();
        else setMonth(next);
      }}
      controller={controller}
      onKeyDownCapture={handleInlineEscape}
      onOpenChange={(open, details) => {
        if (narrow) {
          details.cancel();
          return;
        }
        if (!open && (details.reason === "focus-out" || details.reason === "outside-press")) {
          const target = details.event instanceof FocusEvent && details.event.type === "focusout"
            ? details.event.relatedTarget
            : details.event?.target;
          if (target instanceof HTMLInputElement && (target.id === startId || target.id === endId)) {
            details.cancel();
            return;
          }
        }
        setCalendarOpen(open);
      }}
      onOpenChangeComplete={(open) => {
        openingFromInput.current = false;
        if (open) clickedInput.current?.focus({ preventScroll: true });
        else clickedInput.current = null;
      }}
      onValueChange={(next, details) => {
        if (Array.isArray(next)) onValueChange(next);
        if (details.reason === "input-commit" || details.reason === "preset-press") {
          if (narrow) setCalendarOpen(false);
          else controller.close();
        }
      }}
    >
      <div
        className="investment-performance__custom-range-fields"
        onKeyDown={(event) => {
          // 输入框提交日期后，仍由用户单独确认应用区间。
          if (event.key === "Enter" && event.target instanceof HTMLInputElement) event.preventDefault();
        }}
      >
        {(["start", "end"] as const).map((field, index) => {
          const end = field === "end";
          const inputId = end ? endId : startId;
          const errorId = `${inputId}-error`;
          return (
            <div key={field} className="vibe-date-field">
              <label className="vibe-field__label" htmlFor={inputId}>{end ? "结束日期" : "开始日期"}</label>
              <DatePickerInput
                id={inputId}
                end={end}
                className="vibe-date-field__trigger vibe-date-field__input"
                placeholder="YYYY/MM/DD"
                render={(props, { invalid }) => (
                  <>
                    <span className="vibe-date-field__input-shell">
                      <input
                        {...props}
                        aria-controls={inlineOpen ? calendarId : props["aria-controls"]}
                        aria-describedby={invalid ? `${hintId} ${errorId}` : hintId}
                        data-calendar-active={inlineOpen && activeField === field ? "" : undefined}
                      />
                      <VibeIcon name="calendar" className="vibe-date-field__calendar-icon" />
                    </span>
                    {invalid ? <p className="vibe-date-field__error" id={errorId} role="alert">
                      {end ? "请输入有效日期，结束日期须在开始日期至今天之间。" : "请输入有效日期，开始日期不能晚于今天或结束日期。"}
                    </p> : null}
                  </>
                )}
                onFocus={() => setActiveField(field)}
                onClick={(event) => openFromInput(event.currentTarget, value[index])}
                onKeyDownCapture={(event) => {
                  if (event.nativeEvent.isComposing) return;
                  if (event.altKey && event.key === "ArrowDown") {
                    event.preventDefault();
                    event.stopPropagation();
                    openFromInput(event.currentTarget, value[index]);
                  } else if (!narrow && event.key === "Escape" && controller.isOpen()) {
                    event.preventDefault();
                    event.stopPropagation();
                    controller.close({ reason: "escape-key", event: event.nativeEvent });
                  }
                }}
              />
            </div>
          );
        })}
      </div>
      <p className="vibe-date-field__hint" id={hintId}>输入日期后按 Enter 确认，或从日历选择。</p>
      <div className="vibe-date-field__presets">
        {presets.map(preset => (
          <DatePickerPreset
            key={preset.label}
            value={preset.value}
            render={<VibeButtonSurface variant="text" size="compact" className="vibe-button--range">{preset.label}</VibeButtonSurface>}
          />
        ))}
      </div>
      {narrow ? inlineOpen && (
        <Calendar
          {...calendarSettings}
          id={calendarId}
          role="region"
          aria-label="选择起止日期"
          className="vibe-date-field__calendar vibe-date-field__calendar--range vibe-date-field__calendar--inline"
          mode="range"
          max={max}
          value={value}
          month={month}
          onMonthChange={setMonth}
          onValueChange={(next) => {
            if (!Array.isArray(next) || next.length !== 2) return;
            controller.setValue([next[0], next[1]]);
            closeInlineCalendar();
          }}
        >
          {calendar}
        </Calendar>
      ) : (
        <DatePickerContent
          className="vibe-date-field__calendar vibe-date-field__calendar--range"
          aria-label="选择起止日期"
          anchor={`#${activeId}`}
          align="start"
          sideOffset={8}
          collisionPadding={12}
          finalFocus={`#${activeId}`}
        >
          {calendar}
        </DatePickerContent>
      )}
    </DatePicker>
  );
}
