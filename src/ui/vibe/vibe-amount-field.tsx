"use client";

import { useEffect, useRef, useState } from "react";
import { parseManualAssetRecordAmount } from "@/domain/manual-asset-records";
import { parseSourceInvestmentRecordAmount, type SourceInvestmentRecordKind } from "@/domain/source-investment-records";
import { Field, FieldError, FieldLabel } from "@ui-sdk/react/field";
import { Input } from "@ui-sdk/react/input";

/** 金额规则与写入端共用；失焦或提交后提示，修正输入时立即更新。 */
export function VibeAmountField({ fieldId, label, value, onValueChange, disabled, kind = "balance" }: {
  fieldId: string;
  label: string;
  value: string;
  onValueChange(value: string): void;
  disabled?: boolean;
  kind?: "balance" | SourceInvestmentRecordKind;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [touched, setTouched] = useState(false);
  const formatError = kind === "balance"
    ? "请输入非负金额，最多两位小数、18 位整数"
    : `请输入${kind === "deposit" || kind === "withdrawal" ? "大于 0 的" : "非负"}金额，最多八位小数、18 位整数`;
  let error = "";
  try {
    if (kind === "balance") parseManualAssetRecordAmount(value);
    else parseSourceInvestmentRecordAmount(value, kind);
  } catch {
    error = value.trim() === "" ? "请输入金额" : formatError;
  }
  useEffect(() => {
    inputRef.current?.setCustomValidity(error);
  }, [error]);
  return (
    <Field className="vibe-amount-field" data-vibe-component="amount-field" disabled={disabled} invalid={touched && !!error}>
      <div className="vibe-field" data-testid={`vibe-field-${fieldId}`} data-vibe-component="field">
        <FieldLabel className="vibe-field__label">{label}</FieldLabel>
        <Input
          ref={inputRef}
          id={fieldId}
          className="vibe-field__input"
          value={value}
          inputMode="decimal"
          required
          onValueChange={onValueChange}
          onBlur={() => setTouched(true)}
          onInvalid={(event) => {
            event.preventDefault();
            setTouched(true);
            event.currentTarget.focus();
          }}
        />
      </div>
      <div className="vibe-amount-field__feedback" aria-live="polite" aria-atomic="true">
        <span aria-hidden="true">{formatError}</span>
        <FieldError render={<span />} match={touched && !!error}>{error}</FieldError>
      </div>
    </Field>
  );
}
