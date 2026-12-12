export const WORKBENCH_DESTINATIONS = [
  { href: "/", label: "总览", shortLabel: "总览", icon: "overview", keywords: "首页 趋势" },
  { href: "/assets", label: "资产", shortLabel: "资产", icon: "holdings", keywords: "持仓" },
  { href: "/performance", label: "投资账本", shortLabel: "账本", icon: "performance", keywords: "收益 表现" },
  { href: "/settings", label: "设置", shortLabel: "设置", icon: "security", keywords: "偏好 主题" },
] as const;

export const SETTINGS_SECTIONS = [
  { href: "/settings?view=security", label: "安全", keywords: "设置 登录 通行密钥 Passkey" },
  { href: "/settings?view=data", label: "数据与维护", keywords: "设置" },
  { href: "/settings?view=plugins", label: "插件市场", keywords: "设置 集成 插件" },
] as const;

export const COMMAND_SHORTCUTS = [
  { href: "/asset-sources/new", label: "新增来源", keywords: "添加 接入 账户" },
  { href: "/performance?view=records", label: "记账记录", keywords: "账本 出入金 估值 历史导入" },
  ...SETTINGS_SECTIONS,
  { href: "/settings?view=data#asset-sources", label: "资产来源", keywords: "设置 账户 管理" },
  { href: "/settings?view=data#collection-settlement-title", label: "自动采集与日结", keywords: "设置 后台" },
  { href: "/settings?view=data#data-checks-title", label: "数据检查", keywords: "设置 同步 诊断" },
  { href: "/settings?view=data#history-coverage", label: "历史覆盖", keywords: "设置 观测 缺口 过期" },
  { href: "/settings?view=data#external-services", label: "行情与链上服务", keywords: "设置 节点 参考价格" },
  { href: "/settings?view=data#business-data-backup-title", label: "备份与恢复", keywords: "设置 导入 导出" },
] as const;
