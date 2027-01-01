import { isCalendarDay, isIsoInstant, isRecord } from "@/shared/guards";

export function label(value: unknown, ids: Set<string>) {
  if (typeof value !== "string" || value.length > 80 || /[\p{C}<>]|https?:|bearer |basic /iu.test(value)) return null;
  let text = value.trim();
  for (const id of ids) text = text.replaceAll(id, "••");
  return text.replace(/\d{5,}/g, "••") || null;
}

export function amount(value: unknown) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  if (typeof value === "number" && Math.abs(value) > Number.MAX_SAFE_INTEGER) return null;
  const raw = String(value).trim();
  if (raw.replaceAll(",", "").replace(/^[+-]/, "").split(".")[0].length > 20) return null;
  return /^[+-]?(?:\d{1,20}|\d{1,3}(?:,\d{3}){1,6})(?:\.\d{1,12})?$/.test(raw) ? raw.replaceAll(",", "") : null;
}

// Preserve day-only precision. A missing valuation date is never today's date.
export function date(value: unknown, now: number) {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const raw = String(value).trim().replaceAll("/", "-").replace(/^(\d{4})(\d\d)(\d\d)$/, "$1-$2-$3");
  const local = (ms: number) => new Date(ms + 28_800_000).toISOString().slice(0, 19).replace("T", " ");
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    return isCalendarDay(raw) && raw <= local(now).slice(0, 10) ? raw : null;
  }
  const iso = raw.replace(" ", "T").replace(/(T\d\d:\d\d)$/, "$1:00") + (/T| /.test(raw) && !/(?:Z|[+-]\d\d:\d\d)$/.test(raw) ? "+08:00" : "");
  const ms = /^\d{10}(?:\d{3})?$/.test(raw) ? Number(raw) * (raw.length === 10 ? 1000 : 1)
    : isIsoInstant(iso) ? Date.parse(iso) : NaN;
  return ms > 0 && ms <= now ? local(ms) : null;
}

export function rows(table: unknown): unknown[] | null {
  if (Array.isArray(table)) return table;
  if (!isRecord(table) || !Array.isArray(table.rows) || !Array.isArray(table.columns)) return null;
  const columns = table.columns;
  if (!columns.length || !columns.every(c => typeof c === "string") || new Set(columns).size !== columns.length) return null;
  return table.rows.map(row => Array.isArray(row) && row.length === columns.length
    ? Object.fromEntries(columns.map((key, i) => [key, row[i]])) : null);
}
