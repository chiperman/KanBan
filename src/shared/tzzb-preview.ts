export function tzzbClientName(production: boolean) {
  return production ? "KanBan TZZB 3001" : "KanBan TZZB Local";
}

export function tzzbSite(environment: string) {
  if (environment !== "development" && environment !== "production") return null;
  const production = environment === "production";
  const port = production ? "3001" : "3000";
  return { production, port, origin: "http://localhost:" + port };
}

export type TzzbEntry = { manage: boolean; label: string };

export function tzzbEntry(status: TzzbStatus): TzzbEntry {
  const { issue, running, connected } = status;
  const label = running === "disconnect" ? "正在断开" : running === "sync" ? "正在读取" :
    running ? "正在授权" : issue === "storage" ? "连接存储异常" : issue === "revokeLocal" ? "撤销待核对" :
    !connected ? "账户未连接" : issue === "reauthorize" || issue === "mismatch" ? "需重新授权" :
    issue === "stale" ? "账本待更新" : issue === "holdingMismatch" ? "持仓待核对" :
    issue ? "读取失败" : !status.lastSuccessfulAt ? "已授权，待读取" : "账户已连接";
  return { manage: connected || !!running || !!issue, label };
}
export type TzzbConsent = { manualOnly: boolean; confirmedUnnamed: boolean };
export type TzzbAuthorization = "connect" | "reauthorize";

export type TzzbHolding = {
  code: string;
  name: string | null;
  quantity: string;
  price: string | null;
  cost: string | null;
  value: string | null;
  profit: string | null;
};

export type TzzbHoldingsIssue =
  | "market-total"
  | "price-value"
  | "invalid-row"
  | "market-missing";

export type TzzbHoldingsCheck = {
  status: "verified" | "unverified";
  issues: TzzbHoldingsIssue[];
  reportedRows: number;
};

export const tzzbHoldingsIssueLabels: Record<TzzbHoldingsIssue, string> = {
  "market-total": "逐项市值之和与同花顺总市值不一致",
  "price-value": "至少一项的持有数量乘现价与市值不一致",
  "invalid-row": "部分持仓行字段不完整、代码重复或数量异常",
  "market-missing": "同花顺未返回有效总市值",
};

/** One local view. Never a source snapshot, credential, or ledger entry. */
export type TzzbSnapshot = {
  brokerNamed: boolean;
  syncedAt: number | null;
  asset: string;
  market: string | null;
  available: string | null;
  holdings: TzzbHolding[];
  holdingsCheck: TzzbHoldingsCheck;
};

const stages = {
  preparation: "授权准备", callback: "授权回调", exchange: "换取授权",
  access: "访问权限核验", refresh: "续期权限核验", tools: "查询工具核验",
  accounts: "账户查询", positions: "持仓查询", storage: "本机保存", channel: "本机通信",
};
const categories = {
  network: "网络连接失败", timeout: "请求超时", denied: "请求被拒绝", unavailable: "服务暂不可用",
  invalid: "返回内容不符合要求", scope: "权限范围不符合仅限读取要求", expired: "授权已失效",
  scopeMissing: "未提供权限范围", scopeInvalid: "权限范围格式异常", unexpected: "收到未申请的续期凭据",
  expiry: "未确认有效期", mismatch: "账户核对失败", cancelled: "已取消", failed: "未完成",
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
  consent: "连接设置已变化，请刷新页面后重新确认读取方式和账户归属。",
  cancelled: "已取消同花顺授权，未读取持仓。",
  expired: "授权入口已过期，请重新开始。",
  account: "电脑端未能识别唯一的华林普通账户。请在手机投资账本核对账户，并通过「电脑查看」上传数据。",
  incomplete: "同花顺未返回可确认的账本总额、同步时间或持仓列表。请稍后重试；若仍失败，请在手机投资账本重新同步并上传。",
  revoke: "未能确认授权已撤销。请到同花顺「已授权应用」检查并撤回 KanBan TZZB Preview。",
  revokeLocal: "未能确认同花顺端的撤销结果。请在同花顺「已授权应用」核对本次授权。",
  storage: "本机加密凭证不可用。请检查本机数据目录权限和加密密钥，重启服务后再试。",
  reauthorize: "同花顺只读授权已失效、权限不符或续期未获确认，自动同步已暂停。请点击「重新授权」，用原账户确认仅限读取。",
  mismatch: "同花顺返回的账户与首次授权不符，已停止同步。请用原账户重新授权。",
  otherAccount: "未能匹配原来的华林证券账户。请在同花顺切回原账户后再试。",
  older: "同花顺返回了早于上次的账本数据，已保留上次成功读取的数据。请稍后重新读取；持续回退时请在手机投资账本重新同步并上传。",
  stale: "同花顺账本仍是前一交易日或更早的数据。总资产按原始账本保留，持仓和资金未更新；请在手机投资账本同步并上传后再重新读取。",
  holdingMismatch: "同花顺持仓明细与总市值不一致。总资产仍按原始账本保留，持仓明细未通过核对，也不会用于长桥重估；请在手机投资账本同步并上传后重新读取。",
  network: "无法连接同花顺，请检查网络后重试。",
  timeout: "同花顺响应超时，请稍后重试。",
  busy: "另一个窗口正在处理同花顺连接，请稍后重试。",
  connection: "同花顺连接未完成，请稍后重试。",
} as const;

export type TzzbIssue = keyof typeof previewIssues;

export function tzzbDiagnosticCode(issue: TzzbIssue) {
  return "tzzb:" + issue;
}

export function tzzbIssueFromDiagnosticCode(code: string | null | undefined): TzzbIssue | null {
  if (!code?.startsWith("tzzb:")) return null;
  const issue = code.slice("tzzb:".length);
  return Object.hasOwn(previewIssues, issue) ? issue as TzzbIssue : null;
}

export function tzzbRetryable(issue: TzzbIssue) {
  return ["connection", "network", "timeout", "older", "stale", "holdingMismatch"].includes(issue);
}

export type TzzbStatus = {
  connected: boolean;
  previousRevocationUnconfirmed?: boolean;
  running: TzzbAuthorization | "sync" | "disconnect" | null;
  issue: TzzbIssue | null;
  lastSuccessfulAt: number | null;
  lastAttemptAt: number | null;
  nextReadAt: number | null;
  renewedAt: number | null;
  refreshUntil: number | null;
  accessUntil?: number;
  snapshot: TzzbSnapshot | null;
};
export type TzzbEvent =
  | { phase: "authorize"; url: string }
  | { phase: "finishing" }
  | { phase: "result"; snapshot: TzzbSnapshot }
  | { phase: "connected"; status: TzzbStatus }
  | { phase: "error"; issue: TzzbIssue; diagnostic?: TzzbDiagnostic };

export function isPreviewLaunchUrl(url: unknown): url is string {
  return typeof url === "string" && /^http:\/\/127\.0\.0\.1:\d{4,5}\/begin\/[A-Za-z0-9_-]{32}$/.test(url);
}
