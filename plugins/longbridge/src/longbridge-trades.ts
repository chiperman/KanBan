import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mergeLongbridgeTradeRecords, type LongbridgeTrade } from "@/domain/longbridge-trades";

const runFile = promisify(execFile);
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

async function readExecutions(args: string[], signal: AbortSignal): Promise<unknown> {
  const command = process.env.LONGBRIDGE_SERVE_BIN ?? "longbridge";
  const { stdout } = await runFile(command, args, {
    signal,
    timeout: 50_000,
    maxBuffer: MAX_OUTPUT_BYTES,
    encoding: "utf8",
  });
  try {
    return JSON.parse(stdout);
  } catch {
    throw new Error("长桥成交记录返回格式无效");
  }
}

/**
 * CLI 已负责历史分页和美股方向补齐；本次不使用日期参数，避免美股 v1
 * 历史接口的边缘日期过滤偏差。结果落本地缓存后再按实际成交时间筛选。
 */
export async function readLongbridgeTrades(signal: AbortSignal): Promise<LongbridgeTrade[]> {
  const history = await readExecutions(["order", "executions", "--history", "--format", "json"], signal);
  const today = await readExecutions(["order", "executions", "--format", "json"], signal);
  return mergeLongbridgeTradeRecords(history, today);
}
