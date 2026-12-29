import { randomBytes } from "node:crypto";
import {
  discoverAuthorizationServerMetadata, prepareAuthorizationCodeRequest, refreshAuthorization, registerClient, startAuthorization,
} from "@modelcontextprotocol/client";
import { isRecord } from "@/shared/guards";
import type { TzzbCredentials } from "@/shared/tzzb-credentials";
import { issuer, readPreview, resource } from "./mcp";
import type { TzzbIssue, TzzbSnapshot } from "@/shared/tzzb-preview";
import { AccountError, beijingTime, compareSamples, PreviewError, requirePreview, type Sample } from "./positions";

export const clientName = "KanBan TZZB Preview";
export const observationName = "KanBan TZZB Sync Check";
export const localName = "KanBan TZZB Local";
const scope = "tools.read";
const endpoint = (path: string) => issuer + "oauth2/" + path;
const metadataUrl = issuer + ".well-known/oauth-authorization-server";
const basic = "client_secret_basic";

function restrictedFetch(expected: string, signal: AbortSignal) {
  return (url: string | URL, init?: RequestInit) => {
    requirePreview(String(url) === expected, "同花顺授权服务地址不符，已停止。");
    return fetch(expected, { ...init, redirect: "error", cache: "no-store",
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) });
  };
}

async function authorizationMetadata(signal: AbortSignal) {
  const metadata = await discoverAuthorizationServerMetadata(issuer, { fetchFn: restrictedFetch(metadataUrl, signal) });
  requirePreview(metadata && "revocation_endpoint" in metadata && metadata.issuer === issuer && metadata.authorization_endpoint === endpoint("authorize")
    && metadata.registration_endpoint === endpoint("register") && metadata.token_endpoint === endpoint("token")
    && metadata.revocation_endpoint === endpoint("revoke") && metadata.introspection_endpoint === endpoint("introspect")
    && metadata.code_challenge_methods_supported?.includes("S256")
    && metadata.token_endpoint_auth_methods_supported?.includes(basic)
    && metadata.revocation_endpoint_auth_methods_supported?.includes(basic),
    "同花顺授权地址、PKCE 或撤销方式不符合预期。");
  return metadata;
}

export async function startGrant(redirectUri: string, signal: AbortSignal, observe: boolean | "persistent" = false) {
  const metadata = await authorizationMetadata(signal);
  const name = observe === "persistent" ? localName : observe ? observationName : clientName;
  requirePreview(!observe || metadata.grant_types_supported?.includes("refresh_token"),
    "官方未声明刷新令牌支持，未开始持续授权。");
  const client = await registerClient(issuer, {
    metadata, fetchFn: restrictedFetch(endpoint("register"), signal),
    clientMetadata: { client_name: name, redirect_uris: [redirectUri],
      grant_types: observe ? ["authorization_code", "refresh_token"] : ["authorization_code"],
      response_types: ["code"], token_endpoint_auth_method: basic },
  });
  requirePreview(client.client_id && client.client_secret && client.token_endpoint_auth_method === basic
    && client.redirect_uris?.length === 1 && client.redirect_uris[0] === redirectUri,
    "官方未确认本机回调或撤销所需的客户端凭据，未请求授权。");
  const state = randomBytes(32).toString("base64url");
  const { authorizationUrl, codeVerifier } = await startAuthorization(issuer, {
    metadata, clientInformation: client, redirectUrl: redirectUri, state, scope, resource,
  });
  const encoded = (value: string) => new URLSearchParams({ v: value }).toString().slice(2);
  const auth = "Basic " + Buffer.from(encoded(client.client_id) + ":" + encoded(client.client_secret)).toString("base64");
  return { state, authorizationUrl, codeVerifier, auth, redirectUri, metadata, name, clientId: client.client_id };
}

export type Grant = Awaited<ReturnType<typeof startGrant>>;

export function callbackCode(query: URLSearchParams, state: string) {
  const one = (key: string) => query.getAll(key).length === 1 ? query.get(key) : null;
  if (one("state") !== state || (query.has("iss") && one("iss") !== issuer)) return null;
  if (query.has("error")) return "";
  return one("code") || null;
}

function post(path: "token" | "revoke" | "introspect", auth: string, body: URLSearchParams, signal: AbortSignal) {
  return fetch(endpoint(path), {
    method: "POST", headers: { Authorization: auth, Accept: "application/json" },
    body, signal, cache: "no-store", redirect: "error",
  });
}


type TokenKind = "access_token" | "refresh_token";
type Introspection = { active: boolean; expiry?: number; scope?: string };

async function introspect(auth: string, token: string, kind: TokenKind): Promise<Introspection | undefined> {
  try {
    const r = await post("introspect", auth, new URLSearchParams({ token, token_type_hint: kind }), AbortSignal.timeout(6000));
    if (!r.ok) return;
    const info: unknown = await r.json();
    if (!isRecord(info) || typeof info.active !== "boolean") return;
    const expiry = typeof info.exp === "number" && Number.isSafeInteger(info.exp) && info.exp > 0 && info.exp < 1e11
      ? info.exp * 1000 : undefined;
    return { active: info.active, expiry, scope: typeof info.scope === "string" ? info.scope.trim() : undefined };
  } catch { return; }
}

export type Outcome = { ok: boolean; lines: string[]; snapshot?: TzzbSnapshot; issue?: TzzbIssue };
export type SaveGrant = (credentials: TzzbCredentials) => Promise<void>;
export type PreviewMode = {
  expectedAccount?: string;
  save: (credentials: TzzbCredentials, snapshot: TzzbSnapshot) => Promise<void>;
} | ((observation: Observation) => void);
export type Observation = {
  check(signal: AbortSignal): Promise<Outcome>;
  close(): Promise<Outcome>;
};

function failure(error: unknown) {
  return error instanceof PreviewError ? error.message : "同花顺连接未完成，请检查网络或重新授权。";
}

// Only explicit local connections can pass credentials to the private host
// callback. Browser events, CLI results and diagnostics never contain tokens.
class ReadSession implements Observation {
  private auth: string;
  private clientId: string;
  private metadata?: Grant["metadata"];
  private name: string;
  private access = "";
  private refresh = "";
  private validUntil = 0;
  private active?: boolean;
  private refreshInfo?: Introspection;
  private baseline?: Sample;
  private last?: Sample;
  private closed = false;
  private pending?: Promise<Outcome>;

  constructor({ auth, metadata, name, clientId }: Pick<Grant, "auth" | "clientId" | "name"> & Partial<Pick<Grant, "metadata">>) {
    this.auth = auth;
    this.clientId = clientId;
    this.metadata = metadata;
    this.name = name;
  }

  static restore(saved: TzzbCredentials) {
    const session = new ReadSession({ auth: saved.auth, clientId: saved.clientId, name: localName });
    session.access = saved.access;
    session.refresh = saved.refresh;
    session.validUntil = saved.validUntil;
    session.active = true;
    session.refreshInfo = { active: true, expiry: saved.refreshUntil };
    return session;
  }

  credentials(accountId = this.baseline?.accountId): TzzbCredentials {
    requirePreview(accountId && this.active && this.refreshInfo?.active && this.refreshInfo.expiry &&
      (!this.refreshInfo.scope || this.refreshInfo.scope === scope) &&
      this.refreshInfo.expiry > Date.now() && this.validUntil > Date.now() && this.access && this.refresh,
      "未确认持续只读授权，未保存凭证。");
    return {
      clientId: this.clientId, auth: this.auth, accountId, access: this.access,
      refresh: this.refresh, validUntil: this.validUntil, refreshUntil: this.refreshInfo.expiry, scope,
    };
  }

  private async accept(tokens: Record<string, unknown>, lines: string[], renewed: boolean) {
    const previous = this.refresh;
    const priorExpiry = this.refreshInfo?.expiry;
    const oldAccess = this.access;
    if (typeof tokens.access_token === "string" && tokens.access_token) this.access = tokens.access_token;
    if (typeof tokens.refresh_token === "string" && tokens.refresh_token) this.refresh = tokens.refresh_token;
    this.active = undefined;
    this.refreshInfo = undefined;
    requirePreview(this.access && this.access !== oldAccess && typeof tokens.token_type === "string" &&
      tokens.token_type.toLowerCase() === "bearer" && typeof tokens.scope === "string" && tokens.scope.trim() === scope,
      "未获得新的 tools.read 单一授权，未查询账户。");
    lines.push(renewed ? "已自动换取新的访问令牌，权限仍仅为 tools.read" : "授权范围　tools.read");
    const accessInfo = await introspect(this.auth, this.access, "access_token");
    this.active = accessInfo?.active;
    requirePreview(this.active !== false && (accessInfo?.scope === undefined || accessInfo.scope === scope),
      "访问令牌无效或权限不符，未查询账户。");
    const ttl = tokens.expires_in;
    const hasTtl = typeof ttl === "number" && Number.isSafeInteger(ttl) && ttl > 0 && ttl < 1e9;
    this.validUntil = accessInfo?.expiry ?? (hasTtl ? Date.now() + ttl * 1000 : 0);
    if (hasTtl) lines.push("访问令牌有效期　" + ttl + " 秒，不代表应用授权期限");
    if (!this.refresh) { lines.push("本次未收到刷新令牌"); return; }
    lines.push(!renewed ? "收到刷新令牌" : previous === this.refresh ? "沿用原刷新令牌" : "服务端已轮换刷新令牌");
    this.refreshInfo = await introspect(this.auth, this.refresh, "refresh_token");
    const expiration = this.refreshInfo?.active && this.refreshInfo.expiry;
    if (expiration) {
      const shift = priorExpiry ? expiration - priorExpiry : null;
      lines.push("刷新令牌报告的到期时间　" + beijingTime(expiration) + "（北京时间）" +
        (shift === null ? "" : shift === 0 ? "，与上次相同" : shift > 0 ? "，比上次延后" : "，比上次提前"));
    } else lines.push("未确认刷新令牌的到期时间");
  }

  async open(grant: Grant, code: string, signal: AbortSignal, lines: string[], expectedAccount?: string) {
    const body = prepareAuthorizationCodeRequest(code, grant.codeVerifier, grant.redirectUri);
    body.set("resource", resource);
    signal.throwIfAborted();
    // Once sent, finish the exchange even if the tab closes. We need the
    // issued token to revoke it. The subsequent read remains cancellable.
    const response = await post("token", this.auth, body, AbortSignal.timeout(20000));
    requirePreview(response.ok, "同花顺未完成授权码兑换（HTTP " + response.status + "）。");
    const data: unknown = await response.json();
    requirePreview(isRecord(data), "同花顺未返回授权结果。");
    await this.accept(data, lines, false);
    signal.throwIfAborted();
    const report = await readPreview(this.access, AbortSignal.any([signal, AbortSignal.timeout(65000)]), expectedAccount);
    lines.push(...report.lines);
    if (report.complete) this.baseline = this.last = report.sample;
    return report.snapshot;
  }

  canObserve() {
    return !!this.refresh && !!this.baseline && this.validUntil > 0 && !this.closed;
  }

  private async renew(signal: AbortSignal, lines: string[], beforeExchange?: () => Promise<void>) {
    const metadata = this.metadata ?? await authorizationMetadata(signal);
    requirePreview(metadata.grant_types_supported?.includes("refresh_token"), "同花顺未声明续期支持。");
    const info = await introspect(this.auth, this.access, "access_token");
    lines.push(info?.active === false ? "原访问令牌已失效" : "已到原访问令牌的预计过期时间");
    let status: number | undefined;
    const send = restrictedFetch(endpoint("token"), signal);
    const tokens = await refreshAuthorization(issuer, {
      metadata, clientInformation: { client_id: this.clientId }, resource, refreshToken: this.refresh, scope,
      addClientAuthentication: headers => { headers.set("Authorization", this.auth); },
      fetchFn: async (url, init) => {
        await beforeExchange?.();
        const response = await send(url, init);
        status = response.status;
        return response;
      },
    }).catch(() => {
      const reason = status === 400 || status === 401 || status === 403
        ? "官方未接受刷新，请在官网重新授权。" : "刷新请求未完成，未查询账户。";
      throw new PreviewError(reason + (status ? "（HTTP " + status + "）" : ""));
    });
    await this.accept(tokens, lines, true);
    requirePreview(this.validUntil > 0, "未确认新访问令牌到期时间。");
  }

  async synchronize(saved: TzzbCredentials, signal: AbortSignal, beforeExchange: () => Promise<void>, save: SaveGrant):
    Promise<{ snapshot: TzzbSnapshot } | { issue: TzzbIssue }> {
    if (saved.refreshUntil <= Date.now()) return { issue: "reauthorize" };
    let exchanged = false;
    try {
      const access = this.validUntil > Date.now() + 15_000
        ? await introspect(this.auth, this.access, "access_token") : { active: false };
      if (!access) return { issue: "connection" };
      if (access.scope && access.scope !== scope) return { issue: "reauthorize" };
      if (!access.active) {
        const grant = await introspect(this.auth, this.refresh, "refresh_token");
        if (!grant) return { issue: "connection" };
        if (!grant.active || (grant.scope && grant.scope !== scope)) return { issue: "reauthorize" };
        await this.renew(signal, [], async () => {
          requirePreview(!exchanged, "同一次同步不得重复续期。");
          await beforeExchange();
          exchanged = true;
        });
        // A rotation invalidates the old token even if the following MCP
        // query fails. The host must commit the replacement before we read.
        await save(this.credentials(saved.accountId));
        exchanged = false;
      }
      const report = await readPreview(this.access, AbortSignal.any([signal, AbortSignal.timeout(65_000)]), saved.accountId);
      return report.snapshot ? { snapshot: report.snapshot } : { issue: "incomplete" };
    } catch (error) {
      if (exchanged) {
        if (this.access !== saved.access || this.refresh !== saved.refresh) {
          const cleanup = await this.close();
          if (!cleanup.ok) return { issue: "revokeLocal" };
        }
        return { issue: "reauthorize" };
      }
      return { issue: error instanceof AccountError ? "mismatch" : "connection" };
    }
  }

  private async compare(signal: AbortSignal): Promise<Outcome> {
    const lines = ["本机核对时间　" + beijingTime(Date.now()) + "（北京时间）"];
    try {
      requirePreview(this.baseline && this.canObserve(), "没有可用的跨日核对会话。");
      if (Date.now() >= this.validUntil) {
        try { await this.renew(signal, lines); }
        catch (error) {
          // The server might have consumed a rotating refresh token. Do not replay it.
          this.validUntil = 0;
          throw error;
        }
      } else lines.push("访问令牌仍在有效期内，本次未触发刷新");
      const report = await readPreview(this.access, AbortSignal.any([signal, AbortSignal.timeout(65000)]), this.baseline.accountId);
      lines.push(...report.lines);
      if (report.sample) {
        lines.push("与首次核对相比", ...compareSamples(this.baseline, report.sample));
        if (this.last && this.last !== this.baseline) lines.push("与上次完整核对相比", ...compareSamples(this.last, report.sample));
        if (report.complete) this.last = report.sample;
      }
      return { ok: report.complete, lines };
    } catch (error) {
      lines.push(failure(error));
      return { ok: false, lines };
    }
  }

  async check(signal: AbortSignal) {
    if (this.pending) return this.pending;
    const task = this.compare(signal);
    this.pending = task;
    try { return await task; } finally { this.pending = undefined; }
  }

  async close(): Promise<Outcome> {
    this.closed = true;
    await this.pending;
    let accepted = true;
    const lines: string[] = [];
    for (const kind of ["refresh_token", "access_token"] as const) {
      const token = kind === "refresh_token" ? this.refresh : this.access;
      if (!token) continue;
      try {
        const r = await post("revoke", this.auth, new URLSearchParams({ token, token_type_hint: kind }), AbortSignal.timeout(8000));
        const text = (await r.text()).trim();
        if (r.status !== 200 || (text && JSON.parse(text)?.error !== undefined)) accepted = false;
      } catch { accepted = false; }
    }
    const after = this.access && this.active ? await introspect(this.auth, this.access, "access_token") : undefined;
    const refreshAfter = this.refresh ? await introspect(this.auth, this.refresh, "refresh_token") : undefined;
    if (after?.active === false) lines.push("已确认访问令牌失效。");
    if (this.refreshInfo?.active && refreshAfter?.active === false) lines.push("已确认刷新令牌失效。");
    const ok = accepted && after?.active === false && (!this.refresh || (this.refreshInfo?.active && refreshAfter?.active === false));
    if (!ok) {
      const message = !accepted || after?.active || refreshAfter?.active ? "未确认撤销" :
        "未独立确认全部令牌失效";
      lines.push(message + "，请在官网「已授权应用」检查并撤回 " + this.name + "。");
    }
    this.refresh = this.access = this.auth = "";
    this.baseline = this.last = undefined;
    return { ok: !!ok, lines };
  }
}

export async function syncGrant(saved: TzzbCredentials, signal: AbortSignal,
  beforeExchange: () => Promise<void>, save: SaveGrant) {
  return ReadSession.restore(saved).synchronize(saved, signal, beforeExchange, save);
}

export async function revokeGrant(saved: TzzbCredentials) {
  return (await ReadSession.restore(saved).close()).ok;
}

export async function finishGrant(grant: Grant, code: string, signal: AbortSignal,
  mode?: PreviewMode): Promise<Outcome> {
  const session = new ReadSession(grant);
  const lines: string[] = [];
  let snapshot: TzzbSnapshot | undefined;
  let issue: TzzbIssue = "incomplete";
  try {
    snapshot = await session.open(grant, code, signal, lines, typeof mode === "object" ? mode.expectedAccount : undefined);
    if (typeof mode === "object" && snapshot) {
      signal.throwIfAborted();
      const credentials = session.credentials();
      issue = "storage";
      await mode.save(credentials, snapshot);
      return { ok: true, lines: [] };
    }
    const retain = typeof mode === "function" ? mode : undefined;
    if (retain && snapshot && session.canObserve() && !signal.aborted) {
      retain(session);
      lines.push("跨日核对已开始，凭证和对比基准仅保留在本机进程内存中。可关闭此网页。");
      return { ok: true, lines };
    }
    if (retain) {
      lines.push("缺少有效的刷新令牌、到期时间或完整持仓，跨日核对未启动。");
      snapshot = undefined;
    }
  } catch (error) {
    lines.push(failure(error));
    snapshot = undefined;
    if (issue !== "storage") issue = error instanceof AccountError
      ? typeof mode === "object" && mode.expectedAccount ? "otherAccount" : "account"
      : "connection";
  }
  const cleanup = await session.close();
  if (typeof mode === "object") return { ok: false, lines: [], issue: cleanup.ok ? issue : "revokeLocal" };
  return { ok: !!snapshot && cleanup.ok, lines: [...lines, ...cleanup.lines] };
}
