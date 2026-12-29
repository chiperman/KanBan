import { OWNER_LOCK_EVENT } from "@/shared/session-policy";

export const ASSISTANT_CHANGED = "kanban:assistant-settings";

export class AssistantRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export async function assistantFetch(path: RequestInfo | URL, init?: RequestInit) {
  const response = await fetch(path, { ...init, cache: "no-store" });
  if (response.status === 401) window.dispatchEvent(new Event(OWNER_LOCK_EVENT));
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new AssistantRequestError(body?.error || "暂时无法连接资产助手，请重新打开再试。", response.status);
  }
  return response;
}

export async function assistantRequest<T>(path: string, method = "GET", body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await assistantFetch("/api/assistant/" + path, {
    method, signal,
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  return response.status === 204 ? undefined as T : response.json();
}

export function requestError(error: unknown) {
  return error instanceof Error && /[\u4e00-\u9fff]/.test(error.message)
    ? error.message : "连接中断，请检查网络并重新打开核对。";
}
