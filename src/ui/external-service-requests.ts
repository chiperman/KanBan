import type {
  ExternalServiceConfigurationInput,
  ExternalServiceConfigurationStatus,
  ExternalServiceConnectionStatus,
} from "@/server/ports";
import {
  lockOnUnauthorizedResponse,
  OWNER_SESSION_EXPIRED_MESSAGE,
  readJsonResult,
} from "@/ui/owner-request-lock";
import { isRecord } from "@/shared/guards";

type ServiceSaveResult =
  | { outcome: "confirmed"; status: ExternalServiceConnectionStatus }
  | { outcome: "rejected" | "unconfirmed"; message: string };

const UNCONFIRMED_MESSAGE = "保存结果尚未确认。请先核对状态，输入已保留。";
const READ_FAILURE_MESSAGE = "无法读取配置状态，请重试。";
const READ_TIMEOUT_MESSAGE = "读取配置超时，请重试。";
const READ_NETWORK_MESSAGE = "无法读取配置，请检查网络后重试。";

function isServiceStatus(value: unknown): value is ExternalServiceConnectionStatus {
  return isRecord(value) && typeof value.configured === "boolean" && (
    value.verifiedAt === null ||
    (typeof value.verifiedAt === "string" && Number.isFinite(Date.parse(value.verifiedAt)))
  );
}

function isConfigurationStatus(value: unknown): value is ExternalServiceConfigurationStatus {
  return isRecord(value) && !("error" in value) &&
    isServiceStatus(value.coinGecko) &&
    isServiceStatus(value.ethereumRpc) &&
    isServiceStatus(value.bscRpc);
}

export async function requestExternalServiceSave(
  input: ExternalServiceConfigurationInput,
): Promise<ServiceSaveResult> {
  const signal = AbortSignal.timeout(30_000);
  try {
    const response = await fetch("/api/external-services", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
      signal,
    });
    if (lockOnUnauthorizedResponse(response)) {
      return { outcome: "rejected", message: OWNER_SESSION_EXPIRED_MESSAGE };
    }
    if (response.status >= 500) return { outcome: "unconfirmed", message: UNCONFIRMED_MESSAGE };
    const result = await readJsonResult<unknown>(response);
    signal.throwIfAborted();
    if (!response.ok) {
      const serverError = isRecord(result) && typeof result.error === "string" ? result.error.trim() : "";
      return { outcome: "rejected", message: serverError || "插件配置保存失败，请重试。" };
    }
    if (!isRecord(result) || result.service !== input.service || !isServiceStatus(result.status) ||
      !result.status.configured || !result.status.verifiedAt) {
      return { outcome: "unconfirmed", message: UNCONFIRMED_MESSAGE };
    }
    return { outcome: "confirmed", status: result.status };
  } catch {
    return { outcome: "unconfirmed", message: UNCONFIRMED_MESSAGE };
  }
}

export async function requestExternalServiceStatus(cancel?: AbortSignal): Promise<ExternalServiceConfigurationStatus> {
  const timeout = AbortSignal.timeout(15_000);
  const signal = cancel ? AbortSignal.any([cancel, timeout]) : timeout;
  let response: Response;
  try {
    response = await fetch("/api/external-services", { cache: "no-store", signal });
  } catch {
    throw new Error(signal.aborted ? READ_TIMEOUT_MESSAGE : READ_NETWORK_MESSAGE);
  }
  if (lockOnUnauthorizedResponse(response)) throw new Error(OWNER_SESSION_EXPIRED_MESSAGE);
  if (!response.ok) throw new Error(READ_FAILURE_MESSAGE);
  const result = await readJsonResult<unknown>(response);
  if (signal.aborted) throw new Error(READ_TIMEOUT_MESSAGE);
  if (!isConfigurationStatus(result)) throw new Error(READ_FAILURE_MESSAGE);
  return result;
}
