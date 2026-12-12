# 当前能力与源码导航

源码导航复核日期：2026-11-30；页面分区、导航、三本投资账和插件市场的职责入口已随本次实现更新。验证结果以本次交付说明或获授权的提交正文为准，不继承旧基线验收。阅读顺序与文档效力见 [文档入口](README.md)。

本项目是本地优先、单所有者、只读的个人资产看板。产品边界、金额、本金、来源账本与历史口径以 [CONTEXT](../CONTEXT.md) 和 [有效 ADR](adr/README.md) 为准，本文只维护职责摘要与源码导航；完整目录分工见 [项目结构](../README.md#目录职责)，工程命令见 [脚本索引](../scripts/README.md)。

## 页面职责

| 页面 | 当前职责 | 源码入口 |
| --- | --- | --- |
| `/` 总览 | 总资产、今日变化、默认全部历史的完整趋势；按原币种展示三本账的本金与收益；按来源分布保留各来源总额、较昨日变化与昨日金额 | [页面](../src/app/page.tsx) / [DailyOverviewWorkspace](../src/ui/daily-overview-workspace.tsx) |
| `/assets` 资产 | 展示持仓，标题区提供“新增来源”；持仓中的来源名称进入详情，来源筛选包含无持仓、手工、总览已隐藏和已断开的来源，选定后提供详情入口；旧 `?view=sources#asset-sources` 跳转设置中的资产来源 | [页面](../src/app/assets/page.tsx) / [AssetsHoldingsWorkspace](../src/ui/assets-holdings-workspace.tsx) |
| `/performance` 投资账本 | 美股、A股、虚拟货币三本账；分“收益表现 / 记账记录”，全部日期显示累计表现，其他日期显示区间统计；总资产图从最早账本记录开始，首条真实估值前可显示标明“按累计资金推算”的视觉资金线，收益计算只使用真实估值；记账记录覆盖全部日期，可按类型筛选，组合搜索日期、类型、来源和备注，跨类型定位核对记录；承载历史导入与生效记录维护，入金行附带截至本笔的累计净投入；待确认来源范围与旧资金核对始终保留；记录每页 20 条分页及指定页跳转；A股更新资产，美股与虚拟货币沿用自动同步 | [页面](../src/app/performance/page.tsx) / [InvestmentBooksWorkspace](../src/ui/investment-books-workspace.tsx) |
| `/asset-sources` 兼容入口 | 认证后跳转 `/settings?view=data#asset-sources` | [页面](../src/app/asset-sources/page.tsx) |
| `/asset-sources/[id]` 来源详情 | 以来源真实名称为标题；“资产概况”展示来源余额、趋势并进入所属投资账，“连接与管理”维护名称、类别、授权及生命周期；手工来源可更新资产总额，资金统一在三本账维护 | [页面](../src/app/asset-sources/[id]/page.tsx) / [AssetSourceDetail](../src/ui/asset-source-detail.tsx) / [资产更新表单](../src/ui/manual-asset-record-dialog.tsx) / [手工类别表单](../src/ui/source-manual-asset-class-form.tsx) |
| `/asset-sources/[id]/settings` 资产范围 | 仅适用于 EVM 观察钱包。服务端按当前钱包生成已识别、待确认、已忽略和已关注列表。忽略原生币需二次确认 | [页面](../src/app/asset-sources/[id]/settings/page.tsx) / [分组](../src/ui/evm-token-preference-model.ts) |
| `/settings` 设置 | 分“偏好 / 安全 / 数据与维护 / 插件市场”；插件页展示官方集成、社区收录和外部插件，支持目录安装、明确 GitHub Release 安装、本地 `.tar.gz` 导入，以及启停、卸载、更新和回滚；每次安装显示来源、审核状态、能力、许可证、发布版本和 SHA-256，并提示第三方代码会在本机执行；数据与维护按资产来源、自动采集与日结、数据检查、行情与链上服务、备份与恢复组成纵向设置面板。数据检查在服务端汇总异常，浏览器按来源、日期和观测状态筛选历史覆盖 | [页面](../src/app/settings/page.tsx) / [插件市场](../src/ui/plugin-marketplace.tsx) / [数据检查](../src/ui/data-checks-settings.tsx) / [后台采集状态](../src/ui/background-collection-settings.tsx) |
| `/data-health` 兼容入口 | 认证后跳转 `/settings?view=data#history-coverage`，展开历史覆盖并聚焦收起按钮。快捷命令「历史覆盖」直达同一区域 | [跳转入口](../src/app/data-health/page.tsx) |

主导航为总览、资产、投资账本；桌面设置位于侧栏底部，手机底栏展示四项。实现以 [WorkbenchShell](../src/ui/workbench-shell.tsx) 为准。正式日结不在首页展示，设置页与后台相关能力仍保留；不能按旧规格把首页日结面板恢复。

### 页面内部模块

- 总览入口管理实时来源、展示偏好与页面组装；[daily-overview](../src/ui/daily-overview/) 分离估值与比较数据推导、资产概况、账本摘要和来源分布。
- 投资账本入口保留页面与弹窗状态；[investment-books](../src/ui/investment-books/) 分离趋势和记录列表的数据推导、收益视图、记录视图及各业务表单。账本和手工来源共用 [财务保存弹窗](../src/ui/financial-record-dialog.tsx)，统一保存、取消与结果核对生命周期；业务表单只提供字段、提交内容和核对入口。
- 趋势图保留 [AssetTrendChart](../src/ui/asset-trend-chart.tsx) 公开入口；[asset-trend](../src/ui/asset-trend/) 分离普通与指数绘图、日期轴、提示浮层、资金标记和绘图部件。
- 来源接入的步骤、互斥锁和保存恢复由 [AssetSourceFlow](../src/ui/asset-source-flow.tsx) 编排；[asset-source](../src/ui/asset-source/) 分离选择、配置和确认视图，以及单来源与多链预览请求。
- 插件市场由 [PluginMarketplace](../src/ui/plugin-marketplace.tsx) 编排；[catalog-browser](../src/ui/plugin-marketplace/catalog-browser.tsx) 按官方集成、社区收录和外部插件展示，[确认弹窗](../src/ui/plugin-marketplace/confirmation-dialog.tsx) 和 GitHub 预览共同承载发布来源、校验摘要与本机执行提示。

## 其他实现入口

- 锁定与演示入口在 [首页路由](../src/app/page.tsx)。`/?mode=demo` 使用固定虚构数据；总览中的插件入口进入 `/settings?view=plugins&mode=demo`，复用插件市场卡片预览虚构版本和状态。两处路由均在进入所有者服务之前处理演示分支，演示不调用插件管理 API。
- 统一刷新从 [AssetRefreshProvider](../src/ui/asset-refresh-provider.tsx)、[Coordinator](../src/ui/asset-refresh-coordinator.ts) 沿 [刷新接口](../src/app/api/asset-sources/refresh/route.ts) 追踪到 [服务端刷新状态](../src/server/refresh/asset-refresh-state.ts) 和 [SQLite 周期状态](../src/server/persistence/sqlite-refresh-state-store.ts)。客户端共享状态与服务端并发控制需一并核对，不能照历史轮询计划重建刷新逻辑。
- 各来源适配器、接入事务与覆盖边界见 [来源接入](operations/asset-sources.md)；全部外部来源与 CoinGecko 的源码位于 [plugins/](../plugins/)，构建后随应用提供，通过 [stdio Host](../src/server/asset-source-plugins/stdio-host.ts) 和 [插件管理器](../src/server/asset-source-plugins/manager.ts) 接入。长桥生产读取与身份绑定见 [服务生命周期](operations/service-composition.md)，构建与启动约束见 [工具链](operations/toolchain.md)。
- 插件管理通过 [HTTP 接口](../src/app/api/plugins/route.ts)、[GitHub 路由](../src/app/api/plugins/github/route.ts) 和 [本地导入路由](../src/app/api/plugins/import/route.ts) 提供目录读取、预览、安装和生命周期操作；官方包从构建产物加载，外部包从 `data/source-plugins/` 加载，两个目录保持隔离。开发与协议边界见 [集成开发说明](operations/plugin-development.md)。
- 三本账的归属、历史衔接和旧资金核对见 [ADR-0007](adr/0007-unify-investment-books.md)；计算入口为 [investment-books](../src/domain/investment-books.ts)，迁移、校验和更正共用 [账本服务](../src/server/investment-books.ts)，持久化适配为 [SQLite 账本存储](../src/server/persistence/sqlite-investment-book-store.ts)，写入口为 [账本接口](../src/app/api/investment-books/route.ts)。[错误边界](../src/server/investment-book-errors.ts) 区分写前业务拒绝与未知执行异常，[财务保存请求](../src/ui/financial-record-requests.ts) 统一账本和手工来源的成功确认与结果核对判定。业务备份包含已建立的规范账本及旧原件，单纯导出不触发迁移。
- 财务趋势共用 [AssetTrendPanel](../src/ui/asset-trend-panel.tsx) 的区间、自定义日期与图表状态；默认曲线按日期单调平滑，折线以端点圆点收尾。首页、投资账、来源详情默认全部历史，指标与数据口径由各页提供。证券行情 K 线独立，不在此控件范围内。
- 记账记录、来源持仓明细、手工历史和历史覆盖共用 [表格分页](../src/ui/vibe/vibe-table-pagination.tsx)，每页 20 条并支持直接跳页。主动翻页时按需滚回列表开头并恢复可见焦点。资产页的持仓不分页，直接展示全部筛选结果。
- 资产页与来源详情共用[持仓搜索](../src/ui/asset-holding-display.ts)，支持用空格组合名称、代码、来源和产品。记账记录的[本地搜索](../src/ui/investment-books/use-book-records.ts)不影响累计净投入，切换隐私状态时清空关键词，隐藏关键信息时不搜索备注。
- 资产持仓表的“持仓浮盈亏”在首屏用已有现价、成本与数量计算；“价格变化”优先使用来源涨跌幅，缺失时用同币种现价与昨收补算，数据不足时不推测。该表首条实时行情及首次补齐参考价时立即显示，后续行情继续合并更新。
- 视觉规则从 [设计契约与规范入口](../DESIGN.md) 按主题阅读，复用现有 Vibe 组件与 Token，不从旧规格提取字号、字体或页面布局。

## 任务与验证边界

待跟进事项统一见 [未完成事项](backlog.md)，执行前核对当前实现。自动同步沿用现有只读链路；本次本地验证不等同于真实供应商接口或部署验收。

组合趋势按上海自然日逐来源累计最新有效完整读取，跨批次合并且后续失败不撤销已有成功；首次凑齐时冻结当日基准。合同见 [CONTEXT](../CONTEXT.md)，后台周期、来源互斥与永久运行副本见 [后台自动采集](operations/service-composition.md#后台自动采集)。

页面职责和源码入口改变时更新本文；业务合同或运行行为改变时，同次更新所属现行文档。验证结果记录在交付回复或获授权的提交正文中，历史结果从 Git 查询。
