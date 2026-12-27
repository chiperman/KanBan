import { useId, useState } from "react";
import type { InvestmentPerformanceCustomRange } from "@/domain/investment-performance-trend";
import type { AssetTrendRange } from "../asset-trend-panel";
import { VibeButton } from "../vibe/vibe-button";
import { VibeDateRangeField } from "../vibe/vibe-date-field";
import { VibeDialog } from "../vibe/vibe-dialog";

export function TrendDateDialog({ range, bounds, onClose }: {
  range: AssetTrendRange;
  bounds: InvestmentPerformanceCustomRange | null;
  onClose(): void;
}) {
  const id = useId();
  const [draft, setDraft] = useState<[string, string]>([
    bounds?.startDay ?? range.currentDay, bounds?.endDay ?? range.currentDay,
  ]);
  const [startDay, endDay] = draft;
  const validRange = startDay !== "" && endDay !== "" && startDay <= endDay && endDay <= range.currentDay;

  return <VibeDialog
    aria-label="选择日期"
    className="vibe-date-range-dialog"
    title="选择日期"
    titleId={`${id}-title`}
    onClose={onClose}
    onSubmit={event => {
      event.preventDefault();
      const invalidInput = event.currentTarget.querySelector<HTMLInputElement>('input[aria-invalid="true"]');
      if (invalidInput) {
        invalidInput.focus();
        return;
      }
      if (!validRange || range.pending) return;
      range.onChange("custom", { startDay, endDay });
      onClose();
    }}
    actions={<>
      <VibeButton type="button" variant="text" onClick={onClose}>取消</VibeButton>
      <VibeButton type="submit" variant="primary" disabled={!validRange || range.pending}>应用</VibeButton>
    </>}
  >
    <VibeDateRangeField
      fieldId={`range-${id.replace(/[^a-zA-Z0-9_-]/g, "")}`}
      max={range.currentDay}
      value={draft}
      onValueChange={setDraft}
    />
  </VibeDialog>;
}
