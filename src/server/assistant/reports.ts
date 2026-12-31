import { offsetDay } from "@/domain/calendar-day";
import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { decimalMultiply, decimalToFixed } from "@/domain/decimal";
import type { SqliteAssistantStore } from "../persistence/sqlite-assistant-store";
import { historyInputs, performanceReader } from "./history";
import { readAssistantSnapshot } from "./query";

export function updateReports(store: SqliteAssistantStore, now: Date) {
  const reports = store.reports();
  const { frequency, currency } = reports;
  if (frequency === "off") return;
  const today = shanghaiDay(now);
  const version = store.version();
  const existing = new Map(store.bulletins(-1).map(row => [row.id, row]));
  const periods = new Set<string>();
  function include(type: string, end: string) {
    if (frequency !== type && frequency !== "both") return;
    const prefix = type + ":" + currency + ":";
    periods.add(prefix + end);
    for (const id of existing.keys()) if (id.startsWith(prefix) && id < prefix + today) periods.add(id);
  }
  include("daily", offsetDay(today, -1));
  include("weekly", offsetDay(today, -((new Date(today).getUTCDay() + 6) % 7) - 1));
  const changed = readAssistantSnapshot(store.path, (db, read) => {
    const period = performanceReader(historyInputs(db, read, today, now), currency);
    return [...periods].flatMap(id => {
      const end = id.slice(-10);
      const weekly = id.startsWith("weekly:");
      const start = weekly ? offsetDay(end, -6) : end;
      const title = (weekly ? "投资周报 · " + start + " 至 " : "投资日报 · ") + end + " · " + currency;
      const { profit, issue, returnRatio, net, total } = period(start, end);
      const detail = issue === "missing-rate" || issue === "funding-rate" ? "待补齐汇率，暂不能确认盈亏。" :
        issue || profit === null ? "待补齐期初、账本范围或估值，暂不能确认盈亏。" :
        ["期末资产 " + total, "盈亏 " + profit, "净流入 " + net,
          ...(returnRatio === null ? [] : ["收益率 " + decimalToFixed(decimalMultiply(returnRatio, "100"), 2) + "%"])].join(" · ");
      return existing.get(id)?.detail === detail ? [] : [{ id, title, detail, at: now.toISOString() }];
    });
  });
  if (changed.length) store.revise(reports, changed, version);
}
