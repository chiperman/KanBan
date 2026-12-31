export const tzzbClientName = "KanBan TZZB";

export function tzzbSite(environment: string) {
  if (environment !== "development" && environment !== "production") return null;
  const production = environment === "production";
  const port = production ? "3001" : "3000";
  return { production, port, origin: "http://localhost:" + port };
}

export type TzzbEntry = { manage: boolean; label: string };

export function needsTzzbAuthorization(issue: TzzbIssue | null) {
  return issue === "reauthorize" || issue === "refreshExpiry" || issue === "grantExpired";
}

export type TzzbLifecycleAction = "disconnect" | "restore" | "delete-source-data";

export function hasTzzbSource(status: TzzbStatus) {
  return status.connected || !!status.paused;
}

export function tzzbEntry(status: TzzbStatus): TzzbEntry {
  const { issue, running, connected } = status;
  const label = running === "delete-source-data" ? "正在删除" : running === "restore" ? "正在恢复" :
    running === "disconnect" ? "正在断开" : running === "sync" ? "正在同步" : running === "verify" ? "正在验证" :
    running ? "正在授权" : status.cleanupPending ? "删除待完成" : issue === "storage" ? "连接存储异常" : issue === "revokeLocal" ? "撤销待核对" :
    status.paused ? "已断开" : status.snapshotInvalid ? "快照异常" : !connected ? "未连接" : issue === "grantExpired" ? "授权已到期" : needsTzzbAuthorization(issue) ? "需重新授权" :
    issue === "verificationUnknown" ? "验证结果未确认" : issue ? "验证失败" : status.lastVerifiedAt ? "已连接" : "已保存授权，待验证";
  return { manage: hasTzzbSource(status) || !!running || !!issue, label };
}
export type TzzbAuthorization = "connect" | "reauthorize";

const stages = {
  preparation: "授权准备", callback: "授权回调", exchange: "换取授权",
  access: "访问权限核验", refresh: "续期权限核验", mcp: "MCP 连接验证", storage: "本机保存", channel: "本机通信",
};
const categories = {
  network: "网络连接失败", timeout: "请求超时", denied: "请求被拒绝", unavailable: "服务暂不可用",
  invalid: "返回内容不符合要求", scope: "权限范围不符合仅限读取要求", expired: "授权已失效",
  scopeMissing: "未提供权限范围", scopeInvalid: "权限范围格式异常", unexpected: "收到未申请的续期凭据",
  expiry: "未确认有效期", cancelled: "已取消", failed: "未完成",
};
export type TzzbDiagnostic = { stage: keyof typeof stages; category: keyof typeof categories };

// Only a pair of known codes may cross the plugin boundary. Never spread plugin output.
export function parseTzzbDiagnostic(input: unknown): TzzbDiagnostic | undefined {
  if (!input || typeof input !== "object" || !("stage" in input) || !("category" in input)) return;
  const { stage, category } = input;
  if (typeof stage !== "string" || !Object.hasOwn(stages, stage) ||
      typeof category !== "string" || !Object.hasOwn(categories, category)) return;
  return { stage, category } as TzzbDiagnostic;
}

export function tzzbDiagnosticText(input: TzzbDiagnostic) {
  return stages[input.stage] + " · " + categories[input.category];
}

export const previewIssues = {
  consent: "连接设置已变化，请刷新页面后重新确认授权方式。",
  cancelled: "已取消同花顺授权。",
  expired: "授权入口已过期，请重新开始。",
  grantExpired: "本次授权已到期，请重新授权后再验证连接。",
  verificationUnknown: "未能确认本次验证结果，请检查网络后重新验证。",
  revokeLocal: "未能确认同花顺端的撤销结果。请在同花顺「已授权应用」核对本次授权。",
  storage: "本机加密凭证不可用。请检查本机数据目录权限和加密密钥，重启服务后再试。",
  refreshExpiry: "未能确认续期截止时间，已停止续期。请重新申请短期只读授权。",
  reauthorize: "未能确认只读授权或有效期，请重新授权并确认「仅限读取」。",
  network: "无法连接同花顺，请检查网络后重试。",
  timeout: "同花顺响应超时，请稍后重试。",
  busy: "另一个窗口正在处理同花顺连接，请稍后重试。",
  connection: "同花顺连接未完成，请稍后重试。",
} as const;

export type TzzbIssue = keyof typeof previewIssues;

export type TzzbStatus = {
  assets?: import("./tzzb-assets").TzzbAssets;
  connected: boolean;
  paused?: boolean;
  revision?: string;
  accountCount?: number;
  snapshotInvalid?: boolean;
  cleanupPending?: boolean;
  previousRevocationUnconfirmed?: boolean;
  running: TzzbAuthorization | "sync" | "verify" | TzzbLifecycleAction | null;
  issue: TzzbIssue | null;
  lastVerifiedAt: number | null;
  lastAttemptAt: number | null;
  renewedAt: number | null;
  refreshUntil: number | null;
  accessUntil?: number;
};
export type TzzbSetupData = { status: TzzbStatus; allowRenewal: boolean };
export type TzzbEvent =
  | { phase: "authorize"; url: string }
  | { phase: "finishing" }
  | { phase: "connected"; status: TzzbStatus }
  | { phase: "error"; issue: TzzbIssue; diagnostic?: TzzbDiagnostic };

export function isPreviewLaunchUrl(url: unknown): url is string {
  return typeof url === "string" && /^http:\/\/127\.0\.0\.1:\d{4,5}\/begin\/[A-Za-z0-9_-]{32}$/.test(url);
}
