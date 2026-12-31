import type { AssistantCommand, AssistantState, Proposal, Reading, Turn } from "@/shared/assistant";
import { lockOnUnauthorizedResponse } from "../owner-request-lock";

type Reply<C> = C extends { action: "send" } ? Turn :
  C extends { action: "query" } ? Reading :
  C extends { action: "propose" } ? Proposal :
  C extends { action: "confirm" } ? { id: string } : AssistantState;

export type Request = <C extends AssistantCommand>(command: C) => Promise<Reply<C>>;

export class AccessChanged extends Error {}

export async function request<C extends AssistantCommand | undefined>(
  signal: AbortSignal, command: C, view?: string,
): Promise<Reply<C>> {
  const response = await fetch("/api/assistant", {
    signal, cache: "no-store", credentials: "same-origin", redirect: "error",
    ...(command && {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...command, view }),
    }),
  });
  signal.throwIfAborted();
  if (lockOnUnauthorizedResponse(response) || response.status === 403) {
    throw new AccessChanged("访问权限或工作台已变化，请重新打开助手核对。");
  }
  const data = await response.json().catch(() => null);
  signal.throwIfAborted();
  if (!response.ok || !data) throw new Error(typeof data?.error === "string" ? data.error : "未取得结果，请重试。");
  return data;
}
