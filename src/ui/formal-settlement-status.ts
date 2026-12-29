import type { FormalSettlementExecution, FormalSettlementRunReason, FormalSettlementSchedulerStatus } from "@/server/ports";

const settlementReasonLabel: Record<FormalSettlementRunReason, string> = {
  "no-sources": "没有可参与日结的账户",
  "before-window": "尚未到采集窗口",
  "market-closed": "本轮持有证券市场均休市，不生成日结",
  "calendar-read-failed": "交易日历读取失败，请稍后重试；本次未生成日结",
  "official-close-pending": "官方收盘行情尚未齐备，本次未生成日结",
  "source-read-failed": "账户读取失败，本次未生成日结",
  "candle-read-failed": "官方日 K 读取失败，本次未生成日结",
  "capture-window-missed": "采集窗口内未形成日结，未使用之后的实时数据补写",
  "incomplete-evidence": "估值或账户记录不完整，请查看账户",
  "execution-failed": "本次执行未正常完成，详细错误已隐藏",
  "execution-record-failed": "执行记录未能保存，无法确认本次执行状态",
};

export function settlementIssue(execution: FormalSettlementExecution | null, scheduler: FormalSettlementSchedulerStatus | null) {
  if (execution && (execution.outcome === "error" || execution.settlementStatus === "incomplete" || execution.settlementStatus === "missed")) {
    return execution.reason ? settlementReasonLabel[execution.reason] : "最近一次日结未完成，请检查账户同步状态。";
  }
  if (scheduler?.state === "not-loaded") return "日结任务未启动，请检查本机采集服务。";
  if (scheduler?.state === "query-failed") return "暂时无法确认日结任务状态，请稍后再试。";
  return null;
}
