import { PLUGIN_SERVICES } from "@/domain/plugin-services";
import { managedRecordsHref } from "./investment-books/navigation";

export const PRIMARY_DESTINATIONS = [
  { href: "/", label: "总览", shortLabel: "总览", icon: "overview", keywords: "首页 趋势" },
  { href: "/assets", label: "资产", shortLabel: "资产", icon: "holdings", keywords: "持仓" },
  { href: "/performance", label: "收益", shortLabel: "收益", icon: "performance", keywords: "投资账本 收益分析 表现" },
] as const;

export const SETTINGS_DESTINATION = {
  href: "/settings", label: "设置", shortLabel: "设置", icon: "settings", keywords: "偏好 主题",
} as const;
export const WORKBENCH_DESTINATIONS = [...PRIMARY_DESTINATIONS, SETTINGS_DESTINATION] as const;

export const SETTINGS_SECTIONS = [
  { href: "/settings?view=security", label: "安全", keywords: "设置 登录 通行密钥 Passkey" },
  { href: "/settings?view=data", label: "数据与维护", keywords: "设置" },
  { href: "/settings?view=plugins", label: "插件市场", keywords: "设置 集成 插件" },
] as const;

export const QUICK_COMMANDS = [
  { href: "/performance?entry=balance", label: "更新余额", keywords: "手工 当日余额 资产", icon: "plus" },
  { href: "/performance?view=manage", label: "管理记录", keywords: "账本 记账记录 期初本金 出入金 估值 历史导入", icon: "list" },
  { href: "/performance?entry=record", label: "记账", keywords: "入金 出金 记录", icon: "plus" },
  { href: "/performance?view=records", label: "收益日历", keywords: "每日记录 年度对比 月历 流水", icon: "calendar" },
  { href: "/performance?view=performance", label: "收益分析", keywords: "账本 收益率 走势", icon: "performance" },
] as const;

export const COMMAND_SHORTCUTS = [
  { href: "/asset-sources/new", label: "添加账户", keywords: "新增 接入 平台 钱包 手工" },
  { href: managedRecordsHref("funds"), label: "资金流水", keywords: "投资 出入金" },
  { href: managedRecordsHref("valuations"), label: "历史估值", keywords: "投资 资产金额" },
  ...SETTINGS_SECTIONS,
  { href: "/assets?picker=open", label: "全部账户", keywords: "资产 管理 筛选" },
  { href: "/settings?view=data#source-checks-title", label: "账户同步", keywords: "设置 数据检查 估值 采集 日结 诊断" },
  { href: "/settings?view=data#history-coverage", label: "历史记录", keywords: "设置 历史覆盖 观测 缺口 过期" },
  ...Object.values(PLUGIN_SERVICES).map(({ pluginId, title, field }) => ({
    href: `/settings?view=plugins#plugin-${pluginId}`,
    label: `${title}设置`,
    keywords: `插件 行情 节点 ${field}`,
  })),
  { href: "/settings?view=data#business-data-backup-title", label: "备份与恢复", keywords: "设置 导入 导出" },
] as const;
