# 架构与数据流

KanBan 由 Next.js 工作台、本机服务和独立的来源插件组成。网页版和后台采集可在不同进程运行，通过同一实例的 SQLite 协调。业务含义见[业务规则](../CONTEXT.md)，部署条件见[运行与维护](deployment.md)。

## 页面与身份边界

| 入口 | 数据范围与行为 |
| --- | --- |
| [总览](../src/app/page.tsx) `/` | 先区分演示、锁定与已登录状态。登录后按区间查看资产变动和来源分布，可从快照进入对应日期的来源 |
| [资产](../src/app/assets/page.tsx) `/assets` | `source` 指定来源，`day` 定位历史日期。历史视图不拿当前持仓填缺口 |
| [收益](../src/app/performance/page.tsx) `/performance` | 默认全部账本。`view=records` 查看每日记录，`view=manage` 跨日期核对、导入、更正或作废生效记录 |
| [来源](../src/app/asset-sources/page.tsx) `/asset-sources` | 对账、[新增](../src/app/asset-sources/new/page.tsx)、[重新授权](../src/app/asset-sources/[id]/reauthorize/page.tsx)与[来源设置](../src/app/asset-sources/[id]/page.tsx)分开。钱包另有[代币范围](../src/app/asset-sources/[id]/settings/page.tsx) |
| [设置](../src/app/settings/page.tsx) `/settings` | 默认在「通用」显示偏好。`view=security`、`view=plugins`、`view=data` 分别读取安全、插件市场、数据与维护所需信息。仅登录后的插件市场读取行情与链上服务配置状态。旧 `view=data#external-services` 在浏览器跳转至 `view=plugins#external-services` 并保留已校验的返回目标。[历史覆盖旧入口](../src/app/data-health/page.tsx)登录后跳转到 `/settings?view=data#history-coverage` |

[工作台导航](../src/ui/workbench-navigation.ts)定义主要入口和快捷命令。`/?mode=demo` 与 `/settings?view=plugins&mode=demo` 在读取所有者服务前返回虚构示例。独立[介绍页](../landing/index.html)使用自己的静态数据。三者都不能以演示参数绕过真实接口的鉴权。

## 首屏与跨页切换

[根布局](../src/app/layout.tsx)用 Suspense 隔开客户端接管过程。[首页入口](../src/ui/dashboard-entry.tsx)分离登录、演示和已登录工作台。接管前的普通导航只保留[最后一个目标](../src/ui/initial-portfolio-navigation.tsx)，超时沿原链接访问。直接进入任一受保护页面仍须服务端验证会话。

1. [服务端读取](../src/server/portfolio.ts)按入口组织首屏数据。总览默认只带近一个月的快照明细和各币种此前最近的可用记录，趋势与归因保留全期。资产首屏不读取组合日历史。收益分析首屏省去账户分项，后台补齐按估值范围整理的原币余额，供收益率提示框和每日记录共用。直达每日记录时随首屏提供。
2. [组合工作台](../src/ui/portfolio-workspace.tsx)在三个主页面之间复用会话、计价与隐私偏好和刷新协调。根布局的[行情上下文](../src/ui/longbridge-realtime-provider.tsx)只在已登录工作台内启用。设置和来源页也使用同一条订阅，锁定或离开工作台时关闭并清空报价。总览与收益共享[趋势模块](../src/ui/portfolio-trends.tsx)。[首帧](../src/ui/asset-trend/initial-trend.tsx)和[交互图](../src/ui/asset-trend-chart.tsx)共用曲线数据和纵轴范围。
3. 已登录总览提前请求收益。[工作区预取](../src/ui/portfolio-views.tsx)在页面加载完成或挂载后 500 毫秒两者中较早的时刻发起。第二批快照和日历明细只等脚本请求入队，不等脚本下载完。
4. [客户端](../src/ui/use-portfolio-data.ts)通过[组合接口](../src/app/api/portfolio/route.ts)分批补齐数据。每批核对 `revision`，不一致就整体重读。服务端[历史输入](../src/server/portfolio-inputs.ts)只在同一服务实例和已验证会话中复用，限一份首屏历史，最后一批取走或 15 秒后释放。每批重读账户、权限、手工记录和账本，上海日期、输入或 SQLite 版本变化时重算历史。资产补齐和主动刷新直接读取。工作台数据只在当前会话内存中复用，模块级可复用代码加载请求。补齐明细时复用[账本索引](../src/ui/investment-books/portfolio-indexes.ts)。自动来源的[历史走势](../src/app/api/asset-sources/[id]/history/route.ts)按需读取。
5. 保存、采集、上海日期变化或长时间离开后恢复时重新读取。请求被取代或工作台卸载时取消在途读取。预取失败保留已有数据和重试入口，遇到未授权响应锁定工作台。不能用缓存替代身份检查。

## 服务与持久化

- [页面与 HTTP 路由](../src/app/)负责入口、身份与输入边界。[工作区](../src/ui/)负责展示和交互。[领域层](../src/domain/)维护纯计算和数据约束。财务计算不依赖页面状态或外部网络。
- [服务入口](../src/server/composition.ts)按进程复用实例。[生产装配](../src/server/production.ts)连接 SQLite、凭证、插件与服务端口。独立 CLI 各自装配。仅在 `APP_ENV=test` 的 Node 环境，[启动入口](../src/instrumentation.ts)注入[测试工厂](../src/server/testing/composition.ts)，生产装配拒绝注入。显式调用生产装配的运维脚本不受此替身保护。
- [SQLite 数据库](../src/server/persistence/sqlite-database.ts)初始化连接、迁移、校验并收紧权限。各存储共享该连接和事务。常规账本读取可能触发迁移，需要只读快照时走[业务备份存储](../src/server/persistence/sqlite-business-data-store.ts)的读取路径。
- [投资账本服务](../src/server/investment-books.ts)负责事实校验、迁移与更正。生产和测试分别使用 SQLite 与内存适配器。[账本分析](../src/domain/investment-books.ts)和[区间计算](../src/domain/investment-periods.ts)共用同一份生效记录与来源范围。

## 资产助手

- [助手接口](../src/app/api/assistant/route.ts)逐次校验工作台所有者会话。客户端视图编号只防止旧页面误用新登录，不能用于登录。锁屏后中止在途模型请求，清除内存草案。[只读查询](../src/server/assistant/query.ts)用独立 SQLite 只读快照、账本预览和工作台计算口径，不迁移、同步或保存消息。指定账户不支持账本收益或全局历史走势，查询不会扩大范围。
- [对话服务](../src/server/assistant/service.ts)仅在发送时将问答和计算依据写入本机，界面读取最近 200 轮。配置模型后通过兼容 OpenAI 的 `/chat/completions` 请求解释本轮聚合值，只含动作、日期、范围类型、币种、状态及相关数值。原问题和历史摘要分别逐次授权。历史从本会话最近 8 轮中取相同范围且数据完整的摘要，不发送历史原文。模型返回仅作文字显示，不能执行命令。
- [模型配置](../src/server/assistant/models.ts)只保存加密密钥引用，远程地址要求 HTTPS，本机和内网 IP 允许 HTTP。切换地址需重填密钥或明确清空。对话、模型和简报保存在[独立表](../src/server/persistence/sqlite-assistant-store.ts)，不随业务数据导出。原有实验表保持不动。
- [入出金草案](../src/server/assistant/funding.ts)只在发起登录的内存中保留 10 分钟。确认仅提交提案编号，沿用投资账本校验与事务，同一编号重试不增加记录。重登或服务重启后应先核对账本。
- [本机简报](../src/server/assistant/reports.ts)默认关闭。启用时及后台采集成功后，按上海日期计算昨天或上个完整自然周，复核已生成的相同币种与频率的简报。缺失依据时标为待补齐，内容变化才更新原件和版本。界面显示最近更新的 60 份，简报不调用模型。

## 写入与恢复

来源接入先预览、再重验。新建来源与收益归属登记在同一事务中完成，已有账户沿用已保存的计入范围。凭证由核心管理，供应商能力经[插件协议](operations/plugin-development.md#进程协议与动态授权)调用。

[虚拟货币历史接口](../src/app/api/crypto-history/route.ts)先只读预览，再在同一写事务内重算[导入计划](../src/server/crypto-history.ts)并校验预览版本。按来源、类型和外部账户标识核对身份，以来源和日期去重。依据升级保留前一版，同级冲突整批拒绝。金额与证据写入来源历史表，由[来源、账本与总览](../src/domain/crypto-history.ts)按[核对规则](../CONTEXT.md#导入更正与核对)选值。业务备份保留依据与旧版记录。
[同花顺只读连接](operations/plugin-development.md#同花顺只读连接)仅限本机开发版 3000 和正式版 3001，授权分开保存。「添加账户」和插件市场共用[入口判断](../src/app/asset-sources/tzzb/access.ts)与[连接状态](../src/ui/tzzb-connection.ts)。[本机连接服务](../src/server/asset-source-plugins/tzzb-sync.ts)通过独立插件进程核验授权并初始化 TZZB MCP，[应用层](../src/server/asset-source-plugins/tzzb-assets.ts)按工具能力规划逐户查询、校验归属并保存本机加密快照。[来源管理](../src/ui/asset-sources-workspace.tsx)、[资产](../src/ui/assets-holdings-workspace.tsx)和[总览](../src/ui/tzzb-overview.tsx)通过本机所有者接口读取快照，由[当前总资产计算](../src/domain/current-portfolio.ts)按用户选择在本机合计，并在[本机收益页](../src/ui/investment-books/local-books.ts)按日期合并已归类子账户。普通账户的投资分类保存在 asset_sources.investment_book_id，计入开关在 account_inclusion 表，同花顺逐户选择和日余额随本机快照加密保存。

账本和手工余额共用[保存弹窗](../src/ui/financial-record-dialog.tsx)与[结果判定](../src/ui/financial-record-requests.ts)。[写入错误边界](../src/server/investment-book-errors.ts)只转换写入前可识别的校验与业务冲突。读取、迁移、实际落库或响应中断导致结果未知时，保留输入并先核对已存记录，不能提示用户直接重复提交。

删除来源时，在写事务中登记凭证与归档清理任务。清理长桥归档前复核当前账户绑定，在事务内改名隔离，事务外删除。恢复备份时只登记新数据不再引用的旧来源凭证，失败后可重试。详见[备份与恢复](deployment.md#备份与恢复)。

## 刷新与并发

[网页协调器](../src/ui/asset-refresh-coordinator.ts)经[刷新接口](../src/app/api/asset-sources/refresh/route.ts)与[后台采集](deployment.md#后台自动采集)共用[持久化周期](../src/server/persistence/sqlite-refresh-state-store.ts)。

- [同步服务](../src/server/refresh/asset-synchronization.ts)按来源互斥。提交时在同一事务内复核租约、来源身份、连接状态和时间顺序，再更新快照和观测。断开或重新授权撤销旧任务的写入资格，不能让旧结果覆盖新状态。
- 入队和执行时都检查刷新资格。重试不改变批次起点。以较新的尝试和最终结果为准，晚到的进行中状态不能覆盖已结束的批次。离开工作台或锁定时清空待发手动请求。
- 页面实时行情只更新展示。完整读取、价格更新和正式日结各有独立边界，见[观测与历史](../CONTEXT.md#观测与历史)。
