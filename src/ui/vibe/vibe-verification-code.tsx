"use client";

import {
  createOTPInputController,
  OTPInput,
  OTPInputGroup,
  OTPInputSlot,
} from "@ui-sdk/react/otp-input";
import { useImperativeHandle, useState, type ComponentProps, type Ref } from "react";

export interface VibeVerificationCodeHandle {
  focus(): void;
}

type VibeVerificationCodeProps = Pick<
  ComponentProps<typeof OTPInput>,
  "aria-describedby" | "aria-invalid" | "disabled" | "name" | "onValueChange" | "required" | "value"
> & {
  fieldId: string;
  label: string;
  length?: number;
  ref?: Ref<VibeVerificationCodeHandle>;
};

export function VibeVerificationCode({
  fieldId,
  label,
  length = 6,
  ref,
  ...inputProps
}: VibeVerificationCodeProps) {
  const [controller] = useState(createOTPInputController);
  const invalid = inputProps["aria-invalid"];

  useImperativeHandle(ref, () => controller, [controller]);

  return (
    <div
      className="vibe-verification-code"
      data-testid={`vibe-field-${fieldId}`}
      data-vibe-component="verification-code"
    >
      <label className="vibe-field__label" htmlFor={fieldId}>
        {label}
      </label>
      <OTPInput
        {...inputProps}
        className="vibe-verification-code__control"
        controller={controller}
        id={fieldId}
        maxLength={length}
        pattern="digits"
        onFocus={(event) => {
          if ((invalid === true || invalid === "true") && event.target instanceof HTMLInputElement) {
            event.target.select();
          }
        }}
      >
        <OTPInputGroup className="vibe-verification-code__slots">
          {Array.from({ length }, (_, index) => (
            <OTPInputSlot
              className="vibe-verification-code__slot"
              data-testid={`${fieldId}-slot-${index + 1}`}
              index={index}
              key={index}
            />
          ))}
        </OTPInputGroup>
      </OTPInput>
    </div>
  );
}
