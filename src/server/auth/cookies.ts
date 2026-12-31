import {
  CHALLENGE_COOKIE,
  SESSION_COOKIE,
} from "@/server/auth/session";
import { configuredPublicOrigin, requestOrigin } from "@/server/auth/request-origin";

const COOKIE_BASE = "Path=/; HttpOnly; SameSite=Strict";
const SESSION_COOKIE_BASE = "Path=/; HttpOnly; SameSite=Lax";

function transportAttribute(request: Request): string {
  return requestOrigin(request).protocol === "https:" ? "; Secure" : "";
}

/** WebAuthn 质询 Cookie：短生命周期，仅服务端可读。 */
export function challengeCookieHeader(challenge: string, request: Request): string {
  return `${CHALLENGE_COOKIE}=${challenge}; ${COOKIE_BASE}${transportAttribute(request)}; Max-Age=300`;
}

export function clearChallengeCookieHeader(request: Request): string {
  return `${CHALLENGE_COOKIE}=; ${COOKIE_BASE}${transportAttribute(request)}; Max-Age=0`;
}

/** 会话 Cookie：不设置 Max-Age，浏览器关闭即结束敏感会话。 */
export function sessionCookieHeader(token: string, request: Request): string {
  return `${SESSION_COOKIE}=${token}; ${SESSION_COOKIE_BASE}${transportAttribute(request)}`;
}

export function clearSessionCookieHeader(request: Request): string {
  return `${SESSION_COOKIE}=; ${SESSION_COOKIE_BASE}${transportAttribute(request)}; Max-Age=0`;
}

export function readCookie(request: { headers: Pick<Headers, "get"> }, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return null;
}

/** WebAuthn 使用部署配置指定的 origin 和 RP ID。 */
export function relyingParty(request: Request): {
  rpID: string;
  origin: string;
} {
  const url = configuredPublicOrigin() ?? new URL(request.url);
  return { rpID: url.hostname, origin: url.origin };
}
