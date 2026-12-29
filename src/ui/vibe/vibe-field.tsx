"use client";

import { Input, InputClear, InputGroup } from "@ui-sdk/react/input";
import { Textarea } from "@ui-sdk/react/textarea";
import type {
  InputHTMLAttributes,
  ReactNode,
  Ref,
  TextareaHTMLAttributes,
} from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectLabel,
  SelectTrigger,
} from "@ui-sdk/react/select";
import { useEffect, useMemo, useRef, useState } from "react";

import { restoreFocusAfterOutsidePress } from "@/ui/vibe/restore-focus-after-outside-press";
import { VibeButtonSurface } from "@/ui/vibe/vibe-button";
import { VibeIcon } from "@/ui/vibe/vibe-icon";
import { useCloseOnFieldDisabled } from "@/ui/vibe/use-close-on-field-disabled";

interface VibeFieldProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "className" | "id" | "value" | "defaultValue"> {
  value?: string;
  defaultValue?: string;
  fieldId: string;
  label: string;
  density?: "regular" | "compact";
  ref?: Ref<HTMLInputElement>;
}

export function VibeField({ fieldId, label, density = "regular", ref, ...inputProps }: VibeFieldProps) {
  return (
    <label
      className={density === "compact" ? "vibe-field vibe-field--compact" : "vibe-field"}
      data-testid={`vibe-field-${fieldId}`}
      data-vibe-component="field"
      htmlFor={fieldId}
    >
      <span className="vibe-field__label">{label}</span>
      <Input ref={ref} className="vibe-field__input" id={fieldId} {...inputProps} />
    </label>
  );
}

export function VibeSearchField({
  fieldId,
  label,
  hideLabel = false,
  placeholder,
  ref,
  value,
  onValueChange,
}: {
  fieldId: string;
  label: string;
  hideLabel?: boolean;
  placeholder?: string;
  ref?: Ref<HTMLInputElement>;
  value: string;
  onValueChange(value: string): void;
}) {
  return (
    <div className="vibe-field vibe-field--compact" data-testid={`vibe-field-${fieldId}`} data-vibe-component="field">
      {hideLabel ? null : <label className="vibe-field__label" htmlFor={fieldId}>{label}</label>}
      <InputGroup className="vibe-search">
        <VibeIcon name="search" />
        <Input
          ref={ref}
          className="vibe-field__input"
          id={fieldId}
          type="search"
          autoComplete="off"
          aria-label={hideLabel ? label : undefined}
          placeholder={placeholder}
          value={value}
          onValueChange={onValueChange}
        />
        <InputClear
          aria-label="清空搜索"
          render={<VibeButtonSurface variant="text" shape="square"><VibeIcon name="close" /></VibeButtonSurface>}
        />
      </InputGroup>
    </div>
  );
}

export interface VibeSelectOption<Value extends string = string> {
  disabled?: boolean;
  label: string;
  value: Value;
}

export interface VibeSelectProps<Value extends string = string> {
  disabled?: boolean;
  fieldId: string;
  hideLabel?: boolean;
  label: string;
  onValueChange(value: Value): void;
  options: readonly VibeSelectOption<Value>[];
  placeholder?: string;
  status?: ReactNode;
  description?: string;
  value: Value | null;
  variant?: "field" | "compact" | "wide";
}

export function VibeSelect<Value extends string>({
  disabled = false,
  fieldId,
  hideLabel = false,
  label,
  onValueChange,
  options,
  placeholder = "请选择",
  status,
  description,
  value,
  variant = "field",
}: VibeSelectProps<Value>) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const items = useMemo(() => [...options], [options]);
  const selected = items.find((option) => option.value === value);
  const displayLabel = selected?.label ?? placeholder;
  const rootClassName = variant === "field"
    ? "vibe-select vibe-field vibe-select--field"
    : `vibe-select vibe-select--compact${variant === "wide" ? " vibe-select--wide" : ""}`;

  useCloseOnFieldDisabled(triggerRef, open, setOpen);

  useEffect(() => {
    const list = listRef.current;
    if (!open || !list) return;
    // 弹层避让视口时可能在键盘高亮之后缩短。
    const observer = new ResizeObserver(() => {
      if (list.dataset.modality !== "keyboard" || list.scrollHeight <= list.clientHeight) return;
      list.querySelector("[data-highlighted]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, [open]);

  return (
    <div className={rootClassName} data-vibe-component="select" data-vibe-variant={variant}>
      <Select
        disabled={disabled}
        items={items}
        loop
        virtualFocus
        modal={false}
        open={open && !disabled}
        value={selected?.value ?? null}
        onOpenChange={(next, details) => {
          setOpen(next);
          if (!next && details.reason === "outside-press") restoreFocusAfterOutsidePress(triggerRef.current);
        }}
        onValueChange={(next) => {
          if (next !== null && next !== value && !triggerRef.current?.matches(":disabled")) {
            onValueChange(next);
          }
        }}
      >
        {description && <span id={fieldId + "-description"} hidden>{description}</span>}
        {hideLabel ? null : <SelectLabel className="vibe-field__label">{label}</SelectLabel>}
        <SelectTrigger ref={triggerRef} id={fieldId} aria-describedby={[
          status && fieldId + "-status", description && fieldId + "-description",
        ].filter(Boolean).join(" ") || undefined} className="vibe-select__trigger" aria-label={hideLabel ? `${label}：${displayLabel}` : undefined}>
          {status && <span className="vibe-select__signal" id={fieldId + "-status"}>{status}</span>}
          <span>{displayLabel}</span>
          <span className="vibe-select__chevron" aria-hidden="true" />
        </SelectTrigger>
        <SelectContent
          ref={listRef}
          className="vibe-select__options"
          data-vibe-component="select-options"
          data-vibe-variant={variant}
          align="start"
          alignItemWithTrigger={false}
          sideOffset={8}
          collisionPadding={12}
        >
          {description && <div aria-hidden="true" className="vibe-select__description">{description}</div>}
          {status && <div aria-hidden="true" className="vibe-select__status">{status}</div>}
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value} disabled={option.disabled} className="vibe-select__option">
              <span>{option.label}</span>
              <SelectItemIndicator className="vibe-select__selected-mark" />
            </SelectItem>
          ))}
          {options.length === 0 ? (
            <p className="vibe-select__empty" role="status">暂无可选项</p>
          ) : null}
        </SelectContent>
      </Select>
    </div>
  );
}

export function VibeSelectField<Value extends string>(
  props: Omit<VibeSelectProps<Value>, "variant">,
) {
  return <VibeSelect {...props} variant="field" />;
}

interface VibeTextAreaFieldProps
  extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "className" | "id" | "value" | "defaultValue" | "onSubmit"> {
  value?: string;
  defaultValue?: string;
  fieldId: string;
  label: string;
}

export function VibeTextAreaField({
  fieldId,
  label,
  ...textareaProps
}: VibeTextAreaFieldProps) {
  return (
    <label className="vibe-field" data-vibe-component="field" htmlFor={fieldId}>
      <span className="vibe-field__label">{label}</span>
      <Textarea className="vibe-field__input" id={fieldId} {...textareaProps} />
    </label>
  );
}
