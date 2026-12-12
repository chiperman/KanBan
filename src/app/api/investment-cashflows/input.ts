import type { InvestmentCashflowUpdate } from "@/server/ports";
import { isRecord } from "@/shared/guards";

export function parseCashflowFields(value: unknown): InvestmentCashflowUpdate | null {
  if (!isRecord(value)) return null;
  const fields: Partial<Record<keyof InvestmentCashflowUpdate, string | null>> = {};
  for (const key of ["kind", "occurredAt", "amount", "currency", "note"] as const) {
    const field = value[key];
    if (field === undefined) continue;
    if (typeof field !== "string" && !(key === "note" && field === null)) return null;
    fields[key] = field;
  }
  return Object.keys(fields).length === 0 ? null : fields as InvestmentCashflowUpdate;
}
