import { randomBytes } from "node:crypto";
import {
  discoverAuthorizationServerMetadata, prepareAuthorizationCodeRequest, refreshAuthorization, registerClient, startAuthorization,
} from "@modelcontextprotocol/client";
import { isRecord } from "@/shared/guards";
import type { TzzbCredentials } from "@/shared/tzzb-credentials";
import { issuer, readPreview, resource } from "./mcp";
import { tzzbClientName, type TzzbDiagnostic, type TzzbIssue, type TzzbSnapshot } from "@/shared/tzzb-preview";
import {
  AccountError, AuthorizationError, beijingTime, compareSamples, failureCategory, issueForError, PreviewError, requirePreview, transportCategory, type Sample,
} from "./positions";

export const clientName = "KanBan TZZB Preview";
export const observationName = "KanBan TZZB Sync Check";
const scope = "tools.read";
const endpoint = (path: string) => issuer + "oauth2/" + path;
const metadataUrl = issuer + ".well-known/oauth-authorization-server";
const basic = "client_secret_basic";

function restrictedFetch(expected: string, signal: AbortSignal, fetcher: typeof fetch = fetch) {
  return (url: string | URL, init?: RequestInit) => {
    requirePreview(String(url) === expected, "同花顺授权服务地址不符，已停止。");
    return fetcher(expected, { ...init, redirect: "error", cache: "no-store",
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) }).catch(error => {
        throw new PreviewError("授权服务连接失败。", transportCategory(error));
      });
  };
}

async function authorizationMetadata(signal: AbortSignal, fetcher: typeof fetch = fetch) {
  const metadata = await discoverAuthorizationServerMetadata(issuer, {
    fetchFn: restrictedFetch(metadataUrl, signal, fetcher),
  });
  requirePreview(metadata && "revocation_endpoint" in metadata && metadata.issuer === issuer && metadata.authorization_endpoint === endpoint("authorize")
    && metadata.registration_endpoint === endpoint("register") && metadata.token_endpoint === endpoint("token")
    && metadata.revocation_endpoint === endpoint("revoke") && metadata.introspection_endpoint === endpoint("introspect")
    && metadata.code_challenge_methods_supported?.includes("S256")
    && metadata.token_endpoint_auth_methods_supported?.includes(basic)
    && metadata.revocation_endpoint_auth_methods_supported?.includes(basic),
    "同花顺授权地址、PKCE 或撤销方式不符合预期。");
  return metadata;
}

export async function startGrant(redirectUri: string, signal: AbortSignal, mode: boolean | { production: boolean; manualOnly: boolean }) {
  const metadata = await authorizationMetadata(signal);
  const observe = typeof mode === "object" ? !mode.manualOnly : mode;
  const name = typeof mode === "object" ? tzzbClientName(mode.production) : observe ? observationName : clientName;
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

function post(path: "token" | "revoke" | "introspect", auth: string, body: URLSearchParams,
  signal: AbortSignal, fetcher: typeof fetch = fetch) {
  return fetcher(endpoint(path), {
    method: "POST", headers: { Authorization: auth, Accept: "application/json" },
    body, signal, cache: "no-store", redirect: "error",
  });
}


type TokenKind = "access_token" | "refresh_token";
export type IntrospectionData = { active: boolean; expiry?: number; scope?: string };
export type IntrospectionRead = { ok: true; data: IntrospectionData } | { ok: false; category?: TzzbDiagnostic["category"] };
export type TokenCheck =
  | { ok: true; expiresAt: number }
  | { ok: false; issue: "connection" | "reauthorize"; reason: "inactive" | "expired" | "scope" | "unavailable"; message: string };

function exactScope(value: unknown) {
  return value === scope;
}

/** Introspection is an allow/deny input, never a best-effort hint. */
export function validateIntrospection(read: IntrospectionRead, now: number, fallback: {
  fallbackExpiry?: number;
  label: string;
}): TokenCheck {
  if (!read.ok) {
    return { ok: false, issue: "connection", reason: "unavailable",
      message: `未能确认${fallback.label}状态，未查询账户。` };
  }
  const { active, scope: reportedScope, expiry } = read.data;
  if (active !== true) {
    return { ok: false, issue: "reauthorize", reason: "inactive",
      message: `${fallback.label}已失效，未查询账户。` };
  }
  if (reportedScope === undefined) {
    return { ok: false, issue: "connection", reason: "unavailable",
      message: `${fallback.label}未确认单一只读权限，未查询账户。` };
  }
  if (!exactScope(reportedScope)) {
    return { ok: false, issue: "reauthorize", reason: "scope",
      message: `${fallback.label}权限不只是 tools.read，未查询账户。` };
  }
  const expiresAt = expiry ?? fallback.fallbackExpiry;
  if (expiresAt === undefined || !Number.isFinite(expiresAt)) {
    return { ok: false, issue: "connection", reason: "unavailable",
      message: `未能确认${fallback.label}有效期，未查询账户。` };
  }
  if (expiresAt <= now) {
    return { ok: false, issue: "reauthorize", reason: "expired",
      message: `${fallback.label}已过期，未查询账户。` };
  }
  return { ok: true, expiresAt };
}

async function introspect(auth: string, token: string, kind: TokenKind,
  fetcher: typeof fetch = fetch): Promise<IntrospectionRead> {
  try {
    const r = await post("introspect", auth, new URLSearchParams({ token, token_type_hint: kind }),
      AbortSignal.timeout(6000), fetcher);
    if (!r.ok) return { ok: false, category: r.status === 401 || r.status === 403 ? "denied" : "unavailable" };
    const info: unknown = await r.json();
    if (!isRecord(info) || typeof info.active !== "boolean") return { ok: false };
    if (info.active && Object.hasOwn(info, "scope") && (typeof info.scope !== "string" || !info.scope)) {
      return { ok: false, category: "scopeInvalid" };
    }
    const expiry = typeof info.exp === "number" && Number.isSafeInteger(info.exp) && info.exp > 0 && info.exp < 1e11
      ? info.exp * 1000 : undefined;
    return { ok: true, data: {
      active: info.active, expiry,
      scope: typeof info.scope === "string" ? info.scope : undefined,
    } };
  } catch (error) { return { ok: false, category: error instanceof SyntaxError ? "invalid" : transportCategory(error) }; }
}

export type Outcome = { ok: boolean; lines: string[]; snapshot?: TzzbSnapshot; issue?: TzzbIssue; diagnostic?: TzzbDiagnostic };
export type SaveGrant = (credentials: TzzbCredentials) => Promise<void>;
export type PreviewMode = {
  beforeExchange: () => Promise<void>;
  production: boolean;
  expectedAccount?: string;
  manualOnly: boolean;
  confirmedUnnamed: boolean;
  save: (credentials: TzzbCredentials, snapshot: TzzbSnapshot) => Promise<void>;
} | ((observation: Observation) => void);
export type Observation = {
  check(signal: AbortSignal): Promise<Outcome>;
  close(): Promise<Outcome>;
};

function failure(error: unknown) {
  return error instanceof PreviewError ? error.message : "同花顺连接未完成，请检查网络或重新授权。";
}

export type SessionDeps = {
  fetcher: typeof fetch;
  reader: typeof readPreview;
  now: () => number;
};

function sessionDeps(input: Partial<SessionDeps> = {}): SessionDeps {
  return { fetcher: input.fetcher ?? fetch, reader: input.reader ?? readPreview, now: input.now ?? Date.now };
}

// Only explicit local connections can pass credentials to the private host
// callback. Browser events, CLI results and diagnostics never contain tokens.
export class ReadSession implements Observation {
  private auth: string;
  private clientId: string;
  private metadata?: Grant["metadata"];
  private name: string;
  private readonly fetcher: typeof fetch;
  private readonly reader: typeof readPreview;
  private readonly now: () => number;
  private access = "";
  private refresh = "";
  private validUntil = 0;
  private active?: boolean;
  private refreshInfo?: { active: true; expiry: number };
  private refreshSpent = false;
  private issuanceUnknown = false;
  // Binding needs a validated identity, observation additionally needs reconciled details.
  private boundAccount?: string;
  stage: TzzbDiagnostic["stage"] = "exchange";
  private baseline?: Sample;
  private last?: Sample;
  private closed = false;
  private pending?: Promise<Outcome>;

  constructor({ auth, metadata, name, clientId }: Pick<Grant, "auth" | "clientId" | "name"> & Partial<Pick<Grant, "metadata">>,
    deps: Partial<SessionDeps> = {}) {
    this.auth = auth;
    this.clientId = clientId;
    this.metadata = metadata;
    this.name = name;
    ({ fetcher: this.fetcher, reader: this.reader, now: this.now } = sessionDeps(deps));
  }

  static restore(saved: TzzbCredentials, deps: Partial<SessionDeps> = {}) {
    const session = new ReadSession({ auth: saved.auth, clientId: saved.clientId, name: "KanBan TZZB" }, deps);
    session.access = saved.access;
    session.refresh = saved.refresh ?? "";
    session.validUntil = saved.validUntil;
    return session;
  }

  credentials(accountId = this.boundAccount, manualOnly = false): TzzbCredentials {
    const renewalValid = manualOnly ? !this.refresh :
      this.refresh && this.refreshInfo?.active && this.refreshInfo.expiry && this.refreshInfo.expiry > this.now();
    if (!(accountId && this.active === true && this.validUntil > this.now() && this.access && renewalValid)) {
      throw new AuthorizationError("reauthorize", "未确认可持续的只读授权，未保存凭证。");
    }
    return {
      clientId: this.clientId, auth: this.auth, accountId, access: this.access,
      refresh: this.refresh || null, validUntil: this.validUntil, refreshUntil: this.refreshInfo?.expiry ?? null, scope,
    };
  }

  private async verify(token: string, kind: TokenKind, fallbackExpiry?: number): Promise<TokenCheck & { category?: TzzbDiagnostic["category"] }> {
    const read = await introspect(this.auth, token, kind, this.fetcher);
    const check = validateIntrospection(read, this.now(), {
      fallbackExpiry,
      label: kind === "access_token" ? "访问令牌" : "刷新令牌",
    });
    if (check.ok) return check;
    const category: TzzbDiagnostic["category"] = !read.ok ? read.category ?? "invalid"
      : check.reason === "inactive" || check.reason === "expired" ? "expired"
      : read.data.scope === undefined ? "scopeMissing" : !exactScope(read.data.scope) ? "scope" : "expiry";
    return { ...check, category };
  }

  private tokenExpiry(tokens: Record<string, unknown>) {
    const ttl = tokens.expires_in;
    return typeof ttl === "number" && Number.isSafeInteger(ttl) && ttl > 0 && ttl < 1e9
      ? this.now() + ttl * 1000 : undefined;
  }

  // Register each recognizable value before validating the pair. A rejected
  // SDK response may still contain a live grant that needs to be revoked.
  private rememberIssued(raw: unknown) {
    if (!isRecord(raw) || (!Object.hasOwn(raw, "access_token") && !Object.hasOwn(raw, "refresh_token"))) return;
    const access = raw.access_token;
    const refresh = raw.refresh_token;
    if (typeof access === "string" && access) this.access = access;
    if (typeof refresh === "string" && refresh) this.refresh = refresh;
    this.issuanceUnknown = typeof access !== "string" || !access ||
      (refresh !== undefined && (typeof refresh !== "string" || !refresh));
    this.active = undefined;
    this.refreshInfo = undefined;
    this.validUntil = 0;
  }

  private async accept(tokens: Record<string, unknown>, lines: string[], renewed: boolean) {
    const previous = this.refresh;
    const priorExpiry = this.refreshInfo?.expiry;
    const oldAccess = this.access;
    this.rememberIssued(tokens);
    const access = typeof tokens.access_token === "string" ? tokens.access_token : "";
    if (!access || access === oldAccess) {
      throw new AuthorizationError("connection", "未获得新的访问令牌，未查询账户。");
    }
    if (tokens.refresh_token !== undefined &&
        (typeof tokens.refresh_token !== "string" || tokens.refresh_token.length === 0)) {
      throw new AuthorizationError("connection", "同花顺返回了无法识别的刷新令牌，未查询账户。");
    }
    const tokenScope = tokens.scope;
    if (!exactScope(tokenScope) && !(renewed && tokenScope === undefined)) {
      this.stage = "access";
      throw new AuthorizationError("reauthorize", "未获得单一只读授权，未查询账户。",
        tokenScope === undefined ? "scopeMissing" : typeof tokenScope !== "string" || !tokenScope ? "scopeInvalid" : "scope");
    }
    if (typeof tokens.token_type !== "string" || tokens.token_type.toLowerCase() !== "bearer") {
      throw new AuthorizationError("connection", "同花顺返回了无法识别的令牌类型，未查询账户。");
    }
    const ttl = tokens.expires_in;
    const hasTtl = typeof ttl === "number" && Number.isSafeInteger(ttl) && ttl > 0 && ttl < 1e9;
    this.stage = "access";
    const accessCheck = await this.verify(this.access, "access_token", this.tokenExpiry(tokens));
    if (!accessCheck.ok) throw new AuthorizationError(accessCheck.issue, accessCheck.message, accessCheck.category);
    this.active = true;
    this.validUntil = accessCheck.expiresAt;
    lines.push(renewed ? "已自动换取新的访问令牌，权限仍仅为 tools.read" : "授权范围　tools.read");
    if (hasTtl) lines.push("访问令牌有效期　" + ttl + " 秒，不代表应用授权期限");
    this.stage = "refresh";
    if (!this.refresh) { lines.push("本次未收到刷新令牌"); return; }
    lines.push(!renewed ? "收到刷新令牌" : previous === this.refresh ? "沿用原刷新令牌" : "服务端已轮换刷新令牌");
    const refreshCheck = await this.verify(this.refresh, "refresh_token");
    if (!refreshCheck.ok) throw new AuthorizationError(refreshCheck.issue, refreshCheck.message, refreshCheck.category);
    this.refreshInfo = { active: true, expiry: refreshCheck.expiresAt };
    const shift = priorExpiry ? refreshCheck.expiresAt - priorExpiry : null;
    lines.push("刷新令牌报告的到期时间　" + beijingTime(refreshCheck.expiresAt) + "（北京时间）" +
      (shift === null ? "" : shift === 0 ? "，与上次相同" : shift > 0 ? "，比上次延后" : "，比上次提前"));
  }

  async open(grant: Grant, code: string, signal: AbortSignal, lines: string[], binding?: { expectedAccount?: string; manualOnly: boolean; confirmedUnnamed: boolean }) {
    const body = prepareAuthorizationCodeRequest(code, grant.codeVerifier, grant.redirectUri);
    body.set("resource", resource);
    signal.throwIfAborted();
    // Once sent, finish the exchange even if the tab closes. We need the
    // issued token to revoke it. The subsequent read remains cancellable.
    let response: Response;
    this.issuanceUnknown = true;
    try {
      response = await post("token", this.auth, body, AbortSignal.timeout(20000), this.fetcher);
    } catch (error) {
      throw new AuthorizationError("connection", "同花顺未完成授权码兑换，请检查网络后重试。", transportCategory(error));
    }
    if (!response.ok) {
      this.issuanceUnknown = ![400, 401, 403].includes(response.status);
      this.rememberIssued(await response.json().catch(() => null));
      throw new AuthorizationError(response.status === 400 || response.status === 401 || response.status === 403
        ? "reauthorize" : "connection",
      "同花顺未完成授权码兑换。", response.status >= 500 ? "unavailable" : "denied");
    }
    let data: unknown;
    try { data = await response.json(); }
    catch { throw new AuthorizationError("connection", "同花顺未返回可确认的授权结果。"); }
    requirePreview(isRecord(data), "同花顺未返回可确认的授权结果。");
    await this.accept(data, lines, false);
    signal.throwIfAborted();
    if (binding?.manualOnly && this.refresh) {
      throw new AuthorizationError("reauthorize", "意外收到续期凭据，未查询账户。", "unexpected");
    }
    if (binding && !binding.manualOnly && !this.refresh) {
      throw new AuthorizationError("reauthorize", "未确认续期权限，未查询账户。", "invalid");
    }
    const expectedAccount = binding?.expectedAccount;
    this.stage = "tools";
    const report = await this.reader(this.access, signal, expectedAccount, stage => { this.stage = stage; }, binding?.confirmedUnnamed === true);
    if (report.snapshot && report.sample) {
      if (expectedAccount && report.sample.accountId !== expectedAccount) throw new AccountError("账户核对失败。");
      this.boundAccount = report.sample.accountId;
    }
    lines.push(...report.lines);
    if (report.complete) this.baseline = this.last = report.sample;
    return report.snapshot;
  }

  canObserve() {
    return !!this.refresh && !!this.baseline && this.active === true && !!this.refreshInfo &&
      this.refreshInfo.expiry > this.now() && !this.refreshSpent && !this.closed;
  }

  private async renew(signal: AbortSignal, lines: string[], beforeExchange?: () => Promise<void>) {
    const metadata = this.metadata ?? await authorizationMetadata(signal, this.fetcher);
    if (!metadata.grant_types_supported?.includes("refresh_token")) {
      throw new AuthorizationError("reauthorize", "同花顺未声明续期支持。");
    }
    const refreshCheck = await this.verify(this.refresh, "refresh_token");
    if (!refreshCheck.ok) throw new AuthorizationError(refreshCheck.issue, refreshCheck.message, refreshCheck.category);
    let status: number | undefined;
    let sent = false;
    const send = restrictedFetch(endpoint("token"), signal, this.fetcher);
    let tokens: Record<string, unknown>;
    let cleanupResponse: Response | undefined;
    try {
      tokens = await refreshAuthorization(issuer, {
        metadata, clientInformation: { client_id: this.clientId }, resource, refreshToken: this.refresh, scope,
        addClientAuthentication: headers => { headers.set("Authorization", this.auth); },
        fetchFn: async (url, init) => {
          if (sent) throw new PreviewError("同一次续期不得重复发送刷新请求。");
          await beforeExchange?.();
          sent = true;
          this.refreshSpent = true;
          this.issuanceUnknown = true;
          const response = await send(url, init);
          status = response.status;
          this.issuanceUnknown = ![400, 401, 403].includes(status);
          cleanupResponse = response.clone();
          return response;
        },
      });
    } catch (error) {
      if (cleanupResponse) this.rememberIssued(await cleanupResponse.json().catch(() => null));
      if (error instanceof PreviewError) throw error;
      const explicit = status === 400 || status === 401 || status === 403;
      const issue = explicit || sent ? "reauthorize" as const : "connection" as const;
      const reason = explicit ? "官方未接受刷新，请重新授权。"
        : sent ? "刷新请求已发送但结果未确认，请重新授权。"
          : "刷新请求未完成，未查询账户。";
      throw new AuthorizationError(issue, reason + (status ? "（HTTP " + status + "）" : ""));
    }
    void cleanupResponse?.body?.cancel().catch(() => {});
    await this.accept(tokens, lines, true);
    requirePreview(this.validUntil > this.now(), "未确认新访问令牌到期时间。");
    this.refreshSpent = false;
  }

  private async ensureAccess(signal: AbortSignal, lines: string[], beforeExchange?: () => Promise<void>): Promise<TokenCheck> {
    const access = await this.verify(this.access, "access_token");
    if (access.ok) {
      this.active = true;
      this.validUntil = access.expiresAt;
      if (!this.refresh || access.expiresAt > this.now() + 15_000) return access;
      lines.push("访问令牌即将过期，尝试安全续期");
    } else if (!this.refresh || access.issue === "connection" || access.reason === "scope") {
      return access;
    } else {
      lines.push(access.reason === "expired" ? "原访问令牌已过期" : "原访问令牌已失效");
    }
    await this.renew(signal, lines, beforeExchange);
    return { ok: true, expiresAt: this.validUntil };
  }

  async synchronize(saved: TzzbCredentials, signal: AbortSignal, beforeExchange: () => Promise<void>, save: SaveGrant):
    Promise<{ snapshot: TzzbSnapshot } | { issue: TzzbIssue }> {
    if ((saved.refreshUntil ?? saved.validUntil) <= this.now()) return { issue: "reauthorize" };
    let exchanged = false;
    try {
      const access = await this.ensureAccess(signal, [], async () => {
        requirePreview(!exchanged, "同一次同步不得重复续期。");
        await beforeExchange();
        exchanged = true;
      });
      if (!access.ok) return { issue: access.issue };
      // A rotation invalidates the old token even if the following MCP
      // query fails. The host must commit the replacement before we read.
      if (exchanged) {
        await save(this.credentials(saved.accountId));
        exchanged = false;
      }
      // Only a persisted web binding can match the same account without a
      // broker label. CLI observations always require an explicit label.
      const report = await this.reader(this.access, signal, saved.accountId, undefined, true);
      return report.snapshot ? { snapshot: report.snapshot } : { issue: "incomplete" };
    } catch (error) {
      if (exchanged) {
        if (this.access !== saved.access || this.refresh !== saved.refresh) {
          const cleanup = await this.close();
          if (!cleanup.ok) return { issue: "revokeLocal" };
        }
        return { issue: this.issuanceUnknown ? "revokeLocal" : "reauthorize" };
      }
      return { issue: issueForError(error) ?? (this.refreshSpent ? "reauthorize" : "connection") };
    }
  }

  private async compare(signal: AbortSignal): Promise<Outcome> {
    const lines = ["本机核对时间　" + beijingTime(this.now()) + "（北京时间）"];
    try {
      if (!this.baseline || !this.canObserve()) throw new AuthorizationError("reauthorize", "没有可用的跨日核对会话。");
      const access = await this.ensureAccess(signal, lines);
      if (!access.ok) {
        lines.push(access.message);
        return { ok: false, lines, issue: access.issue };
      }
      const report = await this.reader(this.access, signal, this.baseline.accountId);
      lines.push(...report.lines);
      if (report.sample) {
        lines.push("与首次核对相比", ...compareSamples(this.baseline, report.sample));
        if (this.last && this.last !== this.baseline) lines.push("与上次完整核对相比", ...compareSamples(this.last, report.sample));
        if (report.complete) this.last = report.sample;
      }
      return { ok: report.complete, lines,
        ...(report.complete ? {} : { issue: report.snapshot ? "holdingMismatch" : "incomplete" }) };
    } catch (error) {
      lines.push(failure(error));
      return { ok: false, lines, issue: issueForError(error) ?? (this.refreshSpent ? "reauthorize" : "connection") };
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
    let accepted = !this.issuanceUnknown;
    const lines: string[] = [];
    for (const kind of ["refresh_token", "access_token"] as const) {
      const token = kind === "refresh_token" ? this.refresh : this.access;
      if (!token) continue;
      try {
        const r = await post("revoke", this.auth, new URLSearchParams({ token, token_type_hint: kind }),
          AbortSignal.timeout(8000), this.fetcher);
        const text = (await r.text()).trim();
        if (r.status !== 200 || (text && JSON.parse(text)?.error !== undefined)) accepted = false;
      } catch { accepted = false; }
    }
    const after = this.access ? await introspect(this.auth, this.access, "access_token", this.fetcher) : { ok: false as const };
    const refreshAfter = this.refresh
      ? await introspect(this.auth, this.refresh, "refresh_token", this.fetcher) : { ok: false as const };
    const accessInactive = after.ok && after.data.active === false;
    const refreshInactive = refreshAfter.ok && refreshAfter.data.active === false;
    if (accessInactive) lines.push("已确认访问令牌失效。");
    if (refreshInactive) lines.push("已确认刷新令牌失效。");
    const ok = accepted && (!this.access || accessInactive) && (!this.refresh || refreshInactive);
    if (!ok) {
      const message = !accepted || (this.access && !accessInactive) || (this.refresh && !refreshInactive) ? "未确认撤销" :
        "未独立确认全部令牌失效";
      lines.push(message + "，请在官网「已授权应用」检查并撤回 " + this.name + "。");
    }
    this.refresh = this.access = this.auth = "";
    this.active = undefined;
    this.refreshInfo = undefined;
    this.refreshSpent = false;
    this.boundAccount = undefined;
    this.baseline = this.last = undefined;
    return { ok: !!ok, lines };
  }
}

export async function syncGrant(saved: TzzbCredentials, signal: AbortSignal,
  beforeExchange: () => Promise<void>, save: SaveGrant, deps: Partial<SessionDeps> = {}) {
  return ReadSession.restore(saved, deps).synchronize(saved, signal, beforeExchange, save);
}

export async function revokeGrant(saved: TzzbCredentials, deps: Partial<SessionDeps> = {}) {
  return (await ReadSession.restore(saved, deps).close()).ok;
}

export async function finishGrant(grant: Grant, code: string, signal: AbortSignal,
  mode?: PreviewMode, deps: Partial<SessionDeps> = {}): Promise<Outcome> {
  const session = new ReadSession(grant, deps);
  const lines: string[] = [];
  let snapshot: TzzbSnapshot | undefined;
  let issue: TzzbIssue = "incomplete";
  let diagnostic: TzzbDiagnostic = { stage: "positions", category: "invalid" };
  try {
    const binding = typeof mode === "object" ? mode : {
      manualOnly: typeof mode !== "function", confirmedUnnamed: false,
    };
    if (typeof mode === "object") {
      signal.throwIfAborted();
      try { await mode.beforeExchange(); }
      catch { return { ok: false, lines: [], issue: "storage", diagnostic: { stage: "storage", category: "failed" } }; }
    }
    snapshot = await session.open(grant, code, signal, lines, binding);
    if (typeof mode === "object" && snapshot) {
      signal.throwIfAborted();
      session.stage = mode.manualOnly ? "access" : "refresh";
      const credentials = session.credentials(undefined, mode.manualOnly);
      session.stage = "storage";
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
    diagnostic = { stage: session.stage, category: failureCategory(error) };
    if (issue !== "storage") {
      const mapped = issueForError(error);
      issue = mapped === "mismatch"
        ? typeof mode === "object" && mode.expectedAccount ? "otherAccount" : "account"
        : mapped ?? "connection";
    }
  }
  const cleanup = await session.close();
  if (typeof mode === "object") return { ok: false, lines: [], issue: cleanup.ok ? issue : "revokeLocal", diagnostic };
  return { ok: !!snapshot && snapshot.holdingsCheck.status === "verified" && cleanup.ok,
    lines: [...lines, ...cleanup.lines] };
}
