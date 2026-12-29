/** One local view. Never a source snapshot, credential, or ledger entry. */
export type TzzbEntry = "add" | "manage";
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

export type TzzbSnapshot = {
  brokerNamed: boolean;
  syncedAt: number | null;
  asset: string;
  market: string | null;
  available: string | null;
  holdings: TzzbHolding[];
  holdingsCheck: TzzbHoldingsCheck;
};

export const previewIssues = {
  cancelled: "已取消同花顺授权，未读取持仓。",
  expired: "授权入口已过期，请重新开始。",
  account: "电脑端未能识别唯一的华林普通账户。请在手机投资账本核对账户，并通过「电脑查看」上传数据。",
  incomplete: "同花顺未返回可确认的账本总额、同步时间或持仓列表。请稍后重试；若仍失败，请在手机投资账本重新同步并上传。",
  revoke: "未能确认授权已撤销。请到同花顺「已授权应用」检查并撤回 KanBan TZZB Preview。",
  revokeLocal: "未能确认同花顺端的撤销结果。请在同花顺「已授权应用」核对本次授权。",
  storage: "本机加密凭证不可用。请检查开发数据目录和加密密钥，未启动自动同步。",
  reauthorize: "同花顺只读授权已失效、权限不符或续期未获确认，自动同步已暂停。请点击「重新授权」，用原账户确认仅限读取。",
  mismatch: "同花顺返回的账户与首次授权不符，已停止同步。请用原账户重新授权。",
  otherAccount: "未能匹配原来的华林证券账户。请在同花顺切回原账户后再试。",
  older: "同花顺返回了早于上次的账本数据，已保留上次成功读取的数据。请稍后重新读取；持续回退时请在手机投资账本重新同步并上传。",
  stale: "同花顺账本仍是前一交易日或更早的数据。总资产按原始账本保留，持仓和资金未更新；请在手机投资账本同步并上传后再重新读取。",
  holdingMismatch: "同花顺持仓明细与总市值不一致。总资产仍按原始账本保留，持仓明细未通过核对，也不会用于长桥重估；请在手机投资账本同步并上传后重新读取。",
  network: "无法连接同花顺，未查询持仓，已保留上次成功读取的数据。请检查网络后重试。",
  timeout: "同花顺响应超时，未查询持仓，已保留上次成功读取的数据。请稍后重试。",
  busy: "另一个窗口正在处理同花顺连接，请稍后重试。",
  connection: "未能确认同花顺只读授权或完成查询，未查询持仓，已保留上次成功读取的数据。请稍后重试；若持续失败，请重新授权。",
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
  running: TzzbAuthorization | "sync" | "disconnect" | null;
  issue: TzzbIssue | null;
  lastSuccessfulAt: number | null;
  lastAttemptAt: number | null;
  nextReadAt: number | null;
  renewedAt: number | null;
  refreshUntil: number | null;
  snapshot: TzzbSnapshot | null;
};
export type TzzbEvent =
  | { phase: "authorize"; url: string }
  | { phase: "finishing" }
  | { phase: "result"; snapshot: TzzbSnapshot }
  | { phase: "connected"; status: TzzbStatus; previousRevocationUnconfirmed?: boolean }
  | { phase: "error"; issue: TzzbIssue };

export function isPreviewLaunchUrl(url: unknown): url is string {
  return typeof url === "string" && /^http:\/\/127\.0\.0\.1:\d{4,5}\/begin\/[A-Za-z0-9_-]{32}$/.test(url);
}
