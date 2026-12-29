import { ASSISTANT_SETTINGS } from "@/shared/assistant";
import { managedRecordsHref } from "./investment-books/navigation";

export const PRIMARY_DESTINATIONS = [
  { href: "/", label: "总览", shortLabel: "总览", icon: "overview", keywords: "首页 趋势" },
  { href: "/assets", label: "资产", shortLabel: "资产", icon: "holdings", keywords: "持仓" },
  { href: "/performance", label: "收益", shortLabel: "收益", icon: "performance", keywords: "投资账本 收益分析 表现" },
] as const;

export const CONVERSATIONS_DESTINATION = {
  href: "/conversations", label: "会话", icon: "assistant", keywords: "AI 资产助手 对话 历史",
} as const;

export const SETTINGS_DESTINATION = {
  href: "/settings", label: "设置", shortLabel: "设置", icon: "settings", keywords: "偏好 主题",
} as const;
export const WORKBENCH_DESTINATIONS = [...PRIMARY_DESTINATIONS, SETTINGS_DESTINATION] as const;

export const SETTINGS_SECTIONS = [
  { href: "/settings?view=security", label: "安全", icon: "security", keywords: "设置 登录 通行密钥 Passkey" },
  { href: "/settings?view=data", label: "数据与维护", icon: "database", keywords: "设置" },
  { href: ASSISTANT_SETTINGS, label: "AI 助手", icon: "assistant", keywords: "设置 模型服务 默认模型 本地 Magpie BYOK API Key" },
  { href: "/settings?view=plugins", label: "插件市场", icon: "plugin", keywords: "设置 集成 插件" },
] as const;

export const RECORD_HREF = "/performance?entry=record";

export const QUICK_COMMANDS = [
  { href: "/performance?entry=balance", label: "更新余额", keywords: "手工 当日余额 资产", icon: "plus" },
  { href: "/performance?view=manage", label: "管理记录", keywords: "账本 记账记录 期初本金 出入金 估值 历史导入", icon: "list" },
  { href: RECORD_HREF, label: "记账", keywords: "入金 出金 记录", icon: "plus" },
  { href: "/performance?view=records", label: "收益日历", keywords: "每日记录 年度对比 月历 流水", icon: "calendar" },
  { href: "/performance?view=performance", label: "收益分析", keywords: "账本 收益率 走势", icon: "performance" },
] as const;

export const COMMAND_SHORTCUTS = [
  { href: "/asset-sources/new", label: "新增来源", keywords: "添加 接入 账户" },
  { href: managedRecordsHref("funds"), label: "资金流水", keywords: "投资 出入金" },
  { href: managedRecordsHref("valuations"), label: "历史估值", keywords: "投资 资产金额" },
  ...SETTINGS_SECTIONS,
  { href: "/assets?picker=open", label: "全部来源", keywords: "资产 账户 管理" },
  { href: "/settings?view=data#collection-settlement-title", label: "自动采集与日结", keywords: "设置 后台" },
  { href: "/settings?view=data#data-checks-title", label: "数据检查", keywords: "设置 同步 诊断" },
  { href: "/settings?view=data#history-coverage", label: "历史覆盖", keywords: "设置 观测 缺口 过期" },
  { href: "/settings?view=data#external-services", label: "行情与链上服务", keywords: "设置 节点 参考价格" },
  { href: "/settings?view=data#business-data-backup-title", label: "备份与恢复", keywords: "设置 导入 导出" },
] as const;
