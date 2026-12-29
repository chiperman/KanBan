"use client";

import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control";

import { VibeIcon, type VibeIconName } from "./vibe-icon";
import { VibeTooltip } from "./vibe-tooltip";

export function VibeSegmentedControl<const Value extends string>({
  label, options, value, disabled, onValueChange,
}: {
  label: string;
  options: readonly { value: Value; label: string; count?: number; icon?: VibeIconName }[];
  value: Value | null;
  disabled?: boolean;
  onValueChange(value: Value): void;
}) {
  return (
    <SegmentedControl<Value>
      aria-label={label}
      className="vibe-segmented"
      value={value}
      disabled={disabled}
      onValueChange={next => {
        if (next !== null) onValueChange(next);
      }}
    >
      <SegmentedControlIndicator className="vibe-segmented__indicator" />
      {options.map(option => {
        const item = (
          <SegmentedControlItem key={option.value} className="vibe-segmented__item" data-value={option.value} value={option.value}
            aria-label={option.icon ? option.label : undefined}>
            {option.icon ? <VibeIcon name={option.icon} /> : option.label}
            {option.count !== undefined && <small> {option.count}</small>}
          </SegmentedControlItem>
        );
        return option.icon ? <VibeTooltip key={option.value} label={option.label}>{item}</VibeTooltip> : item;
      })}
    </SegmentedControl>
  );
}
