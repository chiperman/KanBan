import type { PluginManagementStatus } from "@/domain/plugin-management";
import { readCookie } from "@/server/auth/cookies";
import { lookupSession, SESSION_COOKIE } from "@/server/auth/session";
import { tzzbSite } from "@/shared/tzzb-preview";

// OAuth returns to a listener on the machine running KanBan. A public
// dashboard origin, even an authenticated HTTPS one, cannot receive it.
export function localTzzbSite() {
  const site = tzzbSite(process.env.NODE_ENV);
  if (!site || process.env.APP_ENV === "test" || process.env.PORT !== site.port) return null;
  // Only the loopback launcher sets this in the Next child, never the build or collector.
  if (site.production && process.env.KANBAN_LOCAL_WEB_PORT !== site.port) return null;
  return site;
}

// Existing verified grants remain subject to the deployment's renewal policy.
export function allowsSavedTzzbGrant(refresh: string | null) {
  return refresh === null || process.env.KANBAN_TZZB_MANUAL_ONLY !== "1";
}

export function localTzzbHost(headers: Pick<Headers, "get">) {
  const site = localTzzbSite();
  if (!site) return false;
  const host = "localhost:" + site.port;
  const peer = headers.get("x-forwarded-for");
  return headers.get("host") === host &&
    (headers.get("x-forwarded-host") ?? host) === host &&
    (headers.get("x-forwarded-port") ?? site.port) === site.port &&
    (headers.get("x-forwarded-proto") ?? "http") === "http" &&
    (peer === null || ["::1", "127.0.0.1", "::ffff:127.0.0.1"].includes(peer)) &&
    headers.get("forwarded") === null;
}

// Never infer the login origin from a later request. A reverse proxy can
// rewrite every forwarding header on a navigation without an Origin.
export function localTzzbSession(headers: Pick<Headers, "get">) {
  const site = localTzzbSite();
  const token = readCookie({ headers }, SESSION_COOKIE);
  return !!site && !!token && lookupSession(token, new Date())?.loginOrigin === site.origin;
}

export function localTzzbPage(headers: Pick<Headers, "get">) {
  const fetchSite = headers.get("sec-fetch-site");
  return localTzzbHost(headers) && localTzzbSession(headers) &&
    (headers.get("origin") === null || headers.get("origin") === localTzzbSite()?.origin) &&
    (fetchSite === null || fetchSite === "same-origin" || fetchSite === "none");
}

export function localTzzbRequest({ method, headers }: Request) {
  const origin = headers.get("origin");
  return (method === "GET" || method === "POST") && localTzzbHost(headers) &&
    headers.get("sec-fetch-site") === "same-origin" &&
    ((method === "GET" && origin === null) || origin === localTzzbSite()?.origin);
}

export function tzzbEnabled(plugins: PluginManagementStatus | undefined) {
  return !!plugins?.installed.some(p => p.id === "plugin:tzzb" && p.channel === "bundled" && p.enabled && p.healthy);
}
