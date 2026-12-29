import type { ManualAssetRecord, ManualAssetRecordInput } from "@/domain/manual-asset-records";
import { isBookValuationConflictList, type BookValuationChoice, type BookValuationConflict } from "@/domain/investment-books";
import { isRecord } from "@/shared/guards";
import {
  lockOnUnauthorizedResponse,
  OWNER_SESSION_EXPIRED_MESSAGE,
  readJsonResult,
} from "@/ui/owner-request-lock";

export class RecordSaveOutcomeUnknown extends Error {
  constructor() {
    super("尚未确认保存结果。请在新标签页核对最新记录，确认未保存后再重试；当前输入已保留。");
  }
}

export class RecordSaveRejected extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export class RecordValuationConflict extends Error {
  constructor(readonly conflicts: BookValuationConflict[]) {
    super("同一天有不同的资产金额，请选择采用哪一条。");
  }
}

export async function saveRecordRequest(
  url: string,
  { method, body, cancellation }: {
    method: "POST" | "PATCH";
    body: object;
    cancellation: AbortSignal;
  },
) {
  const signal = AbortSignal.any([cancellation, AbortSignal.timeout(30_000)]);
  let response: Response;
  try {
    signal.throwIfAborted();
    response = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
  } catch {
    throw new RecordSaveOutcomeUnknown();
  }
  if (cancellation.aborted) throw new RecordSaveOutcomeUnknown();
  if (lockOnUnauthorizedResponse(response)) throw new Error(OWNER_SESSION_EXPIRED_MESSAGE);
  if (response.status >= 500) throw new RecordSaveOutcomeUnknown();
  const payload = await readJsonResult<unknown>(response);
  if (signal.aborted || !isRecord(payload)) throw new RecordSaveOutcomeUnknown();
  if ("valuationConflicts" in payload) {
    if (response.status === 409 && payload.ok !== true && isBookValuationConflictList(payload.valuationConflicts)) {
      throw new RecordValuationConflict(payload.valuationConflicts);
    }
    throw new RecordSaveOutcomeUnknown();
  }
  if (response.status >= 400 && payload.ok !== true && typeof payload.error === "string" && payload.error.trim()) {
    throw new RecordSaveRejected(payload.error.trim(), response.status);
  }
  if (!response.ok || payload.ok !== true || "error" in payload)
    throw new RecordSaveOutcomeUnknown();
  return payload;
}

export async function bookRequest(body: object, cancellation: AbortSignal) {
  await saveRecordRequest("/api/investment-books", {
    method: "POST",
    body,
    cancellation,
  });
}

export async function manualAssetRecordRequest(
  sourceId: string, input: ManualAssetRecordInput & { previous: ManualAssetRecord | undefined },
  cancellation: AbortSignal, valuationChoices?: BookValuationChoice[],
) {
  await saveRecordRequest(`/api/asset-sources/${encodeURIComponent(sourceId)}`, {
    method: "PATCH",
    body: { action: "manual-record", ...input, valuationChoices },
    cancellation,
  });
}
