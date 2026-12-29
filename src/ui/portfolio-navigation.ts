import { isCalendarDay } from "@/shared/guards";
import type { AssetTrendRangeSelection } from "./asset-trend-panel";

export function portfolioReturn(value: unknown, fallback: string) {
  if (value === "/settings?view=data#source-checks-title") return value;
  if (typeof value !== "string" || !/^\/(?:assets|performance|conversations|asset-sources(?:\/[a-zA-Z0-9_-]+)?)?(?:[?#]|$)/.test(value)) {
    return fallback;
  }
  return value;
}

export function accountHref(sourceId: string, from: string, day?: string) {
  const params = new URLSearchParams({ source: sourceId, from });
  if (day) params.set("day", day);
  return "/assets?" + params;
}

export function rangeParams({ preset, customRange }: AssetTrendRangeSelection) {
  const params = new URLSearchParams({ range: preset });
  if (preset === "custom" && customRange) {
    params.set("start", customRange.startDay);
    params.set("end", customRange.endDay);
  }
  return params;
}

export function readRange(params: Pick<URLSearchParams, "get">, today: string) {
  const preset = params.get("range");
  const startDay = params.get("start");
  const endDay = params.get("end");
  if (preset === "custom" && isCalendarDay(startDay) && isCalendarDay(endDay) &&
      startDay <= endDay && endDay <= today) {
    return { preset, customRange: { startDay, endDay } } as const;
  }
  if (preset === "7d" || preset === "1m" || preset === "all") {
    return { preset, customRange: null } as const;
  }
}
