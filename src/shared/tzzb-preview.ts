/** One local view. Never a source snapshot, credential, or ledger entry. */
export type TzzbEntry = "add" | "manage";
export type TzzbAuthorization = "connect" | "reauthorize";

export type TzzbHolding = {
  code: string;
  name: string | null;
  quantity: string;
  price: string;
  cost: string | null;
  value: string;
  profit: string | null;
};

export type TzzbSnapshot = {
  brokerNamed: boolean;
  syncedAt: number | null;
  asset: string;
  market: string;
  available: string | null;
  holdings: TzzbHolding[];
};

export const previewIssues = {
  cancelled: "已取消同花顺授权，未读取持仓。",
  expired: "授权入口已过期，请重新开始。",
  account: "电脑端未能识别唯一的华林普通账户。请在手机投资账本核对账户，并通过「电脑查看」上传数据。",
  incomplete: "持仓为空、字段不完整或市值核对未通过。请在手机投资账本同步后重新上传，本次未显示持仓。",
  revoke: "未能确认授权已撤销。请到同花顺「已授权应用」检查并撤回 KanBan TZZB Preview。",
  revokeLocal: "未能确认同花顺端的撤销结果。请在同花顺「已授权应用」核对本次授权。",
  storage: "本机加密凭证不可用。请检查开发数据目录和加密密钥，未启动自动同步。",
  reauthorize: "授权已失效或续期未获确认，自动同步已暂停。请点击「重新授权」。",
  mismatch: "同花顺返回的账户与首次授权不符，已停止同步。请用原账户重新授权。",
  otherAccount: "未能匹配原来的华林证券账户。请在同花顺切回原账户后再试。",
  older: "同花顺返回了更早的数据或缺少同步时间，已保留上次核对通过的持仓。",
  busy: "另一个窗口正在处理同花顺连接，请稍后重试。",
  connection: "未能完成只读查询。请检查同花顺连接和授权范围后重试。",
} as const;

export type TzzbIssue = keyof typeof previewIssues;
export type TzzbStatus = {
  connected: boolean;
  running: TzzbAuthorization | "sync" | "disconnect" | null;
  issue: TzzbIssue | null;
  readAt: number | null;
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
