import type { AssetRefreshReport } from "./asset-sync";

/** 手动动作只有在目标来源已被当前批次成功或安全淘汰时才算完成。 */
export function manualRefreshReportSatisfies(
  report: AssetRefreshReport,
  sourceIds?: readonly string[],
): boolean {
  if (report.skipped !== undefined) return report.skipped !== "not-due";
  if (sourceIds !== undefined) {
    if (report.sourceResults === undefined) return false;
    return sourceIds.every((sourceId) => {
      const result = report.sourceResults?.find((item) => item.sourceId === sourceId);
      return result?.outcome === "success" || result?.outcome === "superseded";
    });
  }
  return report.failureCount === 0;
}
