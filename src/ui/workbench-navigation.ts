import { portfolioReturn } from "./portfolio-navigation";
import { managedRecordsHref } from "./investment-books/navigation";

export const PRIMARY_DESTINATIONS = [
  { href: "/", label: "总览", shortLabel: "总览", icon: "overview", keywords: "首页 趋势" },
  { href: "/assets", label: "资产", shortLabel: "资产", icon: "holdings", keywords: "持仓" },
  { href: "/performance", label: "收益", shortLabel: "收益", icon: "performance", keywords: "投资账本 收益分析 表现" },
] as const;

export const SETTINGS_DESTINATION = {
  href: "/settings", label: "设置", shortLabel: "设置", icon: "settings", keywords: "通用 偏好 主题",
} as const;
export const WORKBENCH_DESTINATIONS = [...PRIMARY_DESTINATIONS, SETTINGS_DESTINATION] as const;

export const SETTINGS_SECTIONS = [
  { href: "/settings", view: "preferences", label: "通用", icon: "sliders", keywords: "设置 偏好 主题" },
  { href: "/settings?view=security", view: "security", label: "安全", icon: "security", keywords: "设置 登录 通行密钥 Passkey" },
  { href: "/settings?view=plugins", view: "plugins", label: "插件市场", icon: "plugin", keywords: "设置 集成 插件" },
  { href: "/settings?view=data", view: "data", label: "数据与维护", icon: "database", keywords: "设置" },
] as const;

export function settingsView(value: unknown) {
  return SETTINGS_SECTIONS.find(section => section.view === value)?.view ?? "preferences";
}

export const externalServicesHref = "/settings?view=plugins#external-services";

export function settingsHref(href: string, from: string) {
  if (from === "/") return href;
  const [path, anchor] = href.split("#");
  return path + (path.includes("?") ? "&" : "?") + "from=" + encodeURIComponent(from) + (anchor ? "#" + anchor : "");
}

export function settingsHrefFromLocation(href: string) {
  const { pathname, search, hash } = window.location;
  const from = pathname === SETTINGS_DESTINATION.href
    ? new URLSearchParams(search).get("from")
    : pathname + search + hash;
  return settingsHref(href, portfolioReturn(from, "/"));
}

export function revisitAnchoredSettings(href: string, entry?: string) {
  return href.startsWith("/settings?") && revisitsAnchoredEntry(href, entry);
}

// App Router 会复用首次加载的锚点，重访同一路由时可能重复追加锚点或展开已收起的设置。
export function revisitsAnchoredEntry(href: string, entry = performance.getEntriesByType("navigation")[0]?.name) {
  if (!entry) return false;
  const initial = new URL(entry);
  return Boolean(initial.hash) && initial.pathname + initial.search === href.split("#")[0];
}

export const QUICK_COMMANDS = [
  { href: "/performance?entry=balance", label: "更新余额", keywords: "手工 当日余额 资产", icon: "plus" },
  { href: "/performance?entry=settings", label: "账本设置", keywords: "期初本金 收益 归属", icon: "sliders" },
  { href: "/performance?entry=record", label: "记账", keywords: "入金 出金 记录", icon: "plus" },
  { href: "/performance?view=records", label: "收益日历", keywords: "每日记录 年度对比 月历 流水", icon: "calendar" },
  { href: "/performance?view=performance", label: "收益分析", keywords: "账本 收益率 走势", icon: "performance" },
] as const;

export const COMMAND_SHORTCUTS = [
  { href: "/asset-sources", label: "来源管理", keywords: "账户 来源对账 历史覆盖" },
  { href: "/asset-sources/new", label: "添加账户", keywords: "新增来源 接入 平台 钱包 手工" },
  { href: managedRecordsHref("funds"), label: "资金流水", keywords: "投资 出入金" },
  { href: managedRecordsHref("valuations"), label: "历史估值", keywords: "投资 资产金额" },
  { href: "/performance?view=manage", label: "管理记录", keywords: "账本 记账记录 出入金 估值 历史导入" },
  ...SETTINGS_SECTIONS.filter(section => section.view !== "preferences"),
  { href: "/assets?picker=open", label: "全部账户", keywords: "资产 全部来源 管理 筛选" },
  { href: "/settings?view=data#collection-settlement-title", label: "自动采集与日结", keywords: "设置 后台" },
  { href: "/settings?view=data#data-checks-title", label: "数据检查", keywords: "设置 同步 诊断" },
  { href: "/settings?view=data#history-coverage", label: "历史覆盖", keywords: "设置 观测 缺口 过期" },
  { href: externalServicesHref, label: "行情与链上服务", keywords: "设置 节点 参考价格" },
  { href: "/settings?view=data#business-data-backup-title", label: "备份与恢复", keywords: "设置 导入 导出" },
] as const;
