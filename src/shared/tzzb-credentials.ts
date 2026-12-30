import { isRecord } from "./guards";

/** Private stdio contract between the local credential store and the bundled plugin. */
export type TzzbCredentials = {
  clientId: string;
  auth: string;
  accountId: string;
  access: string;
  refresh: string | null;
  validUntil: number;
  refreshUntil: number | null;
  scope: "tools.read";
};

function text(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max && !/[\p{C}]/u.test(value);
}

export function credentialsFrom(value: unknown): TzzbCredentials {
  if (!isRecord(value)) throw new Error("同花顺授权格式无效");
  const { clientId, auth, accountId, access, refresh, validUntil, refreshUntil, scope } = value;
  if (!text(clientId, 1024) || !text(auth, 8192) || !/^Basic [A-Za-z0-9+/]+=*$/.test(auth) ||
    !text(accountId, 512) || !text(access, 32768) ||
    typeof validUntil !== "number" || !Number.isSafeInteger(validUntil) || validUntil <= 0 ||
    !(refresh === null && refreshUntil === null ||
      text(refresh, 32768) && typeof refreshUntil === "number" && Number.isSafeInteger(refreshUntil) && refreshUntil > 0) ||
    scope !== "tools.read") throw new Error("同花顺授权格式无效");
  return { clientId, auth, accountId, access, refresh, validUntil, refreshUntil, scope };
}
