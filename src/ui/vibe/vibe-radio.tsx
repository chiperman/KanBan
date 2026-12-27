"use client";

import { RadioGroup } from "@ui-sdk/react/radio";
import type { ReactNode } from "react";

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
