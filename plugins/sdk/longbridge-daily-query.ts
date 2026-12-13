export const LONG_BRIDGE_DAILY_PATH = "/v1/portfolio/profit-analysis-summary";

export function isDailyAssetDay(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

export function dailyAssetQuery(day: string) {
  if (!isDailyAssetDay(day)) throw new Error("长桥每日资产日期无效");
  return { start: String(Date.parse(`${day}T00:00:00+08:00`) / 1000), end: String(Date.parse(`${day}T23:59:59+08:00`) / 1000) };
}
