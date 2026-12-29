import { isCalendarDay } from "@/shared/guards";
import type { InvestmentBookId } from "@/domain/investment-books";
import type { Period } from "@/domain/investment-periods";

export const DEFAULT_PERFORMANCE_PRESET = "all";

export type RecordFilter = "all" | "funds" | "valuations";
type RecordCheck = { recordId: string } | { recordDay: string; recordSource: string } | { voidCheck: string };

export function managedRecordsHref(recordFilter: RecordFilter, book?: InvestmentBookId, check?: RecordCheck) {
  const params = new URLSearchParams({ view: "manage", recordFilter });
  if (book) params.set("book", book);
  if (check) for (const [key, value] of Object.entries(check)) params.set(key, value);
  return "/performance?" + params;
}

export type EarningsChange = Record<string, string | undefined>;
export const clearIntervalFilter = { flowCalendar:undefined, flowStart:undefined, flowEnd:undefined, flowKind:undefined, includeStart:undefined };

export function setEarningsParams(changes: EarningsChange, push = false) {
  const params = new URLSearchParams(window.location.search);
  for (const [key, value] of Object.entries(changes)) {
    if (value === undefined) params.delete(key);
    else params.set(key, value);
  }
  const path = "/performance" + (params.size ? "?" + params : "");
  if (push) window.history.pushState(null, "", path);
  else window.history.replaceState(null, "", path);
}

export function flowPeriod(params: Pick<URLSearchParams,"get">, currentDay: string): Period | undefined {
  const start = params.get("flowStart"), end = params.get("flowEnd");
  if (isCalendarDay(start) && isCalendarDay(end) && start <= end && end <= currentDay) {
    return { start, end, calendar:params.get("flowCalendar") === "1", includeStart:params.get("includeStart") === "1" };
  }
}
