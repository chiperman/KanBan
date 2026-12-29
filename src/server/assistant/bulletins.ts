import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { decimalCompare, decimalMultiply } from "@/domain/decimal";
import { offsetDay } from "@/domain/investment-periods";
import { monitoringEnabled, type AssistantBulletin } from "@/shared/assistant-profile";
import type { AppServices } from "../app-services";
import { portfolioReader } from "./portfolio";

type Source = Pick<
  AppServices,
  "assetSources" | "manualAssetRecords" | "investmentBooks" | "dailyAssetSnapshots" | "assistant" | "clock"
>;
type Notice = Omit<AssistantBulletin, "seen">;

// 仅使用本地快照。前台检查和后台采集可能同时运行，保存时同时校验配置版本与唯一事件标识。
export async function checkBulletins(services: Source) {
  const store = services.assistant;
  const profile = store.profile();
  if (!monitoringEnabled(profile)) return;
  const now = services.clock.now(),
    at = now.toISOString();
  const today = shanghaiDay(now);
  const yesterday = offsetDay(today, -1);
  const weekEnd = offsetDay(today, -((new Date(today).getUTCDay() + 6) % 7) - 1);
  const reader = portfolioReader(services, now, profile.currency);
  const notices: Notice[] = [];
  async function report(title: string, start: string, end: string) {
    const id = title + "-" + end;
    if (store.hasBulletin(id)) return;
    const result = await reader.performance({ period: "custom", start, end });
    const range = start === end ? end : start + " 至 " + end;
    const detail =
      result.issue ||
      ("profit" in result && result.profit !== null
        ? (result.estimated ? "含沿用估值或汇率，估算" : "") +
          "盈亏 " +
          result.profit +
          " " +
          result.currency +
          (result.returnPercent ? " · 收益率 " + result.returnPercent : "") +
          (result.netFlow !== null ? " · 净流入 " + result.netFlow + " " + result.currency : "")
        : "缺少可比估值，暂不能确认收益。");
    notices.push({ id, at, title: title + " · " + range, detail, question: range + " 各账本收益如何？" });
  }
  if (profile.reports === "both" || profile.reports === "daily") await report("投资日报", yesterday, yesterday);
  if (profile.reports === "both" || profile.reports === "weekly") await report("投资周报", offsetDay(weekEnd, -6), weekEnd);
  if (profile.concentration !== null && !store.hasBulletin("concentration-" + today)) {
    const top = await reader.concentration();
    if (top && top.percent >= profile.concentration)
      notices.push({
        id: "concentration-" + today,
        at,
        title: "单项持仓达到提醒线",
        detail: top.symbol + " 占总资产 " + top.label + "，设置的提醒线为 " + profile.concentration + "%。",
        question: "当前持仓集中度如何？",
      });
  }
  if (profile.loss !== null && !store.hasBulletin("loss-" + today)) {
    const result = await reader.performance({ period: "today" });
    if (
      "returnRatio" in result &&
      result.returnRatio &&
      !result.estimated &&
      !result.issue &&
      decimalCompare(decimalMultiply(result.returnRatio, "100"), "-" + profile.loss) <= 0
    )
      notices.push({
        id: "loss-" + today,
        at,
        title: "账本单日亏损达到提醒线",
        detail: today + " 收益率 " + result.returnPercent + "，设置的亏损提醒线为 " + profile.loss + "%。",
        question: today + " 各账本盈亏是多少？",
      });
  }
  store.notify(profile.version, notices);
}
