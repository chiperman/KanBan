"use client";

import { Radio, RadioGroup } from "@ui-sdk/react/radio";
import type { ComponentProps, ReactNode } from "react";

import { VibeButton, VibeButtonSurface } from "@/ui/vibe/vibe-button";

export function VibeRadioGroup<Value extends string>({ children, className, disabled, label, value, onValueChange }: {
  children: ReactNode;
  className?: string;
  disabled?: boolean;
  label: string;
  value: Value | null;
  onValueChange(value: Value): void;
}) {
  return (
    <RadioGroup<Value>
      aria-label={label}
      className={className}
      data-vibe-component="radio-group"
      disabled={disabled}
      value={value}
      onValueChange={(next) => {
        if (next !== null) onValueChange(next);
      }}
    >
      {children}
    </RadioGroup>
  );
}

type RadioButtonProps = Omit<ComponentProps<typeof VibeButton>, "value" | "onClick" | "type">;

export function VibeRadio({ children, checkedVariant, disabled, value, variant, ...buttonProps }: RadioButtonProps & {
  checkedVariant?: RadioButtonProps["variant"];
  value: string;
}) {
  return (
    <Radio
      disabled={disabled}
      value={value}
      render={(part, { checked }) => (
        <VibeButtonSurface {...buttonProps} {...part} variant={checked ? checkedVariant ?? variant : variant}>
          {children}
        </VibeButtonSurface>
      )}
    />
  );
}
