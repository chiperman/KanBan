import type { ManualAssetRecord } from "@/server/ports";
import {
  lockOnUnauthorizedResponse,
  OWNER_SESSION_EXPIRED_MESSAGE,
  readJsonResult,
} from "@/ui/owner-request-lock";
import { isRecord } from "@/shared/guards";

export type AssetSourceSettingCommand =
  | { action: "portfolio"; portfolio: import("@/domain/account-portfolio").AccountPortfolio; key?: string }
  | { action: "rename"; displayName: string }
  | {
    action: "evm-token-preference";
    assetKeys: string[];
    status: "included" | "ignored";
  };

export type AssetSourceCommand =
  | AssetSourceSettingCommand
  | { action: "disconnect" | "restore"; manual?: boolean }
  | { action: "delete-source-data"; confirmation: "DELETE_SOURCE_DATA" }
  | { action: "delete-manual-record"; previous: ManualAssetRecord };

export type AssetSourceCommandResult =
  | { outcome: "confirmed"; cleanupPending?: boolean; revocationUnconfirmed?: boolean }
  | { outcome: "rejected"; message: string }
  | { outcome: "unconfirmed"; message: string };

const COMMAND_FEEDBACK = {
  portfolio: {
    rejected: "账户设置未保存，请重试。",
    unconfirmed: "保存结果暂时无法确认，请刷新核对账户设置。",
  },
  rename: {
    rejected: "保存名称失败，请重试。",
    unconfirmed: "尚未确认名称是否保存。请先在新标签页核对当前设置，确认未保存后再重试。",
  },
  "evm-token-preference": {
    rejected: "保存资产范围失败，请重试。",
    unconfirmed: "尚未确认资产范围是否保存。请先在新标签页核对当前设置，确认未保存后再重试。",
  },
  disconnect: {
    rejected: "断开来源失败，请重试。",
    unconfirmed: "尚未确认是否断开。请先在新标签页核对来源状态，确认未断开后再重新操作。",
  },
  restore: {
    rejected: "恢复连接失败，请重试。",
    unconfirmed: "尚未确认是否恢复连接。请先在新标签页核对来源状态，确认未恢复后再重新操作。",
  },
  "delete-source-data": {
    rejected: "删除来源数据失败，请重试。",
    unconfirmed: "尚未确认来源是否删除。请先在新标签页核对来源列表，确认仍存在后再重新发起删除。",
  },
  "delete-manual-record": {
    rejected: "删除记录失败，请重试。",
    unconfirmed: "尚未确认该日记录是否删除。请先在新标签页核对最新记录，确认仍存在后再重新操作。",
  },
} satisfies Record<AssetSourceCommand["action"], { rejected: string; unconfirmed: string }>;

export async function requestAssetSourceCommand(
  sourceId: string,
  command: AssetSourceCommand,
  cancellation: AbortSignal,
  tzzbRevision?: string,
): Promise<AssetSourceCommandResult> {
  const signal = AbortSignal.any([cancellation, AbortSignal.timeout(tzzbRevision ? 60_000 : 30_000)]);
  const lifecycleVerb = (command.action === "disconnect" || command.action === "restore") && command.manual
    ? (command.action === "disconnect" ? "停用" : "恢复")
    : null;
  const feedback = lifecycleVerb ? {
    rejected: `${lifecycleVerb}账户失败，请重试。`,
    unconfirmed: `尚未确认账户是否${lifecycleVerb}。请先在新标签页核对账户状态，再决定是否重试。`,
  } : COMMAND_FEEDBACK[command.action];
  const unconfirmed = {
    outcome: "unconfirmed",
    message: tzzbRevision !== undefined && command.action === "delete-source-data"
      ? "尚未确认删除是否完成。请在新标签页核对整份授权的状态，仅在仍需清理时重新发起删除。"
      : feedback.unconfirmed,
  } as const;
  const deleting = command.action === "delete-source-data" || command.action === "delete-manual-record";
  const body = command.action === "delete-source-data"
    ? { confirmation: command.confirmation }
    : command.action === "delete-manual-record"
      ? { action: "manual-record", day: command.previous.day, previous: command.previous }
      : command.action === "disconnect" || command.action === "restore"
        ? { action: command.action }
        : command;
  try {
    const response = tzzbRevision !== undefined ? await fetch("/api/asset-sources/tzzb", {
      method: "POST", signal, redirect: "error",
      body: command.action === "portfolio" ? JSON.stringify({ key: command.key, portfolio: command.portfolio }) : undefined,
      headers: {
        ...(command.action === "portfolio" && { "Content-Type": "application/json" }),
        "x-kanban-tzzb": command.action,
        "x-kanban-revision": tzzbRevision,
        ...(command.action === "delete-source-data" && { "x-kanban-confirmation": command.confirmation }),
      },
    }) : await fetch(`/api/asset-sources/${encodeURIComponent(sourceId)}`, {
      method: deleting ? "DELETE" : "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    if (lockOnUnauthorizedResponse(response)) {
      return { outcome: "rejected", message: OWNER_SESSION_EXPIRED_MESSAGE };
    }
    if (response.status >= 500) return unconfirmed;
    const result = await readJsonResult<unknown>(response);
    signal.throwIfAborted();
    if (response.status >= 400 && response.status < 500) {
      const error = isRecord(result) && typeof result.error === "string" ? result.error.trim() : "";
      return { outcome: "rejected", message: error || feedback.rejected };
    }
    if (!response.ok || !isRecord(result) || result.ok !== true || "error" in result) {
      return unconfirmed;
    }
    return {
      outcome: "confirmed",
      ...(result.revocationUnconfirmed === true && { revocationUnconfirmed: true }),
      ...(isRecord(result) && result.cleanupPending === true
        ? { cleanupPending: true }
        : {}),
    };
  } catch {
    return unconfirmed;
  }
}
