"use client";

import { Input } from "@ui-sdk/react/input";
import { Textarea } from "@ui-sdk/react/textarea";
import type {
  InputHTMLAttributes,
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
import { useMemo, useRef, useState } from "react";

import { restoreFocusAfterOutsidePress } from "@/ui/vibe/restore-focus-after-outside-press";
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
  value: Value;
  variant?: "field" | "compact" | "wide";
}

export function VibeSelect<Value extends string>({
  disabled = false,
  fieldId,
  hideLabel = false,
  label,
  onValueChange,
  options,
  value,
  variant = "field",
}: VibeSelectProps<Value>) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const items = useMemo(() => [...options], [options]);
  const selected = items.find((option) => option.value === value);
  const rootClassName = variant === "field"
    ? "vibe-select vibe-field vibe-select--field"
    : `vibe-select vibe-select--compact${variant === "wide" ? " vibe-select--wide" : ""}`;

  useCloseOnFieldDisabled(triggerRef, open, setOpen);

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
        {hideLabel ? null : <SelectLabel className="vibe-field__label">{label}</SelectLabel>}
        <SelectTrigger ref={triggerRef} id={fieldId} className="vibe-select__trigger" aria-label={hideLabel ? `${label}：${selected?.label ?? "请选择"}` : undefined}>
          <span>{selected?.label ?? "请选择"}</span>
          <span className="vibe-select__chevron" aria-hidden="true" />
        </SelectTrigger>
        <SelectContent
          className="vibe-select__options"
          data-vibe-component="select-options"
          data-vibe-variant={variant}
          align="start"
          alignItemWithTrigger={false}
          sideOffset={4}
          collisionPadding={12}
        >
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
