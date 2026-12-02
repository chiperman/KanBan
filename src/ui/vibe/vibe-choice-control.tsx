"use client";

import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox";
import { Radio, RadioIndicator } from "@ui-sdk/react/radio";
import type { ComponentProps } from "react";

export function VibeCheckbox(props: ComponentProps<typeof Checkbox>) {
  return (
    <Checkbox {...props} className="vibe-choice-control vibe-choice-control--checkbox">
      <CheckboxIndicator />
    </Checkbox>
  );
}

export function VibeRadioControl(props: ComponentProps<typeof Radio>) {
  return (
    <Radio {...props} className="vibe-choice-control vibe-choice-control--radio">
      <RadioIndicator />
    </Radio>
  );
}
