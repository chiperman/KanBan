# 架构与数据流

KanBan 由 Next.js 工作台、本机服务和独立的插件组成。网页版和后台采集可在不同进程运行，通过同一实例的 SQLite 协调。业务含义见[业务规则](../CONTEXT.md)，部署条件见[运行与维护](deployment.md)。

## 页面与身份边界

| 入口 | 数据范围与行为 |
| --- | --- |
| [总览](../src/app/page.tsx) `/` | 先区分演示、锁定与已登录状态。登录后按区间查看资产变动和账户分布，可从快照进入对应日期的账户 |
| [资产](../src/app/assets/page.tsx) `/assets` | `picker=open` 打开全部账户，`source` 指定账户，`day` 定位历史日期。历史视图不拿当前持仓填缺口 |
| [收益](../src/app/performance/page.tsx) `/performance` | 默认全部账本。`view=records` 查看每日记录，`view=manage` 跨日期核对、导入、更正或作废生效记录 |
| [账户管理](../src/app/asset-sources/page.tsx) `/asset-sources` | 对账、[添加账户](../src/app/asset-sources/new/page.tsx)、[重新授权](../src/app/asset-sources/[id]/reauthorize/page.tsx)与[账户设置](../src/app/asset-sources/[id]/page.tsx)分开。钱包另有[代币范围](../src/app/asset-sources/[id]/settings/page.tsx) |
| [设置](../src/app/settings/page.tsx) `/settings` | 默认显示偏好。`view=security`、`view=data`、`view=plugins` 分别读取安全、数据与维护、插件市场所需信息。[历史记录入口](../src/app/data-health/page.tsx)登录后跳转到 `/settings?view=data#history-coverage` |

[工作台导航](../src/ui/workbench-navigation.ts)定义主要入口和快捷命令。`/?mode=demo` 与 `/settings?view=plugins&mode=demo` 在读取所有者服务前返回虚构示例。独立[介绍页](../landing/index.html)使用自己的静态数据。三者都不能以演示参数绕过真实接口的鉴权。

## 首屏与跨页切换

[根布局](../src/app/layout.tsx)用 Suspense 隔开客户端接管过程。[首页入口](../src/ui/dashboard-entry.tsx)分离登录、演示和已登录工作台。接管前的普通导航只保留[最后一个目标](../src/ui/initial-portfolio-navigation.tsx)，超时沿原链接访问。直接进入任一受保护页面仍须服务端验证会话。

1. [服务端读取](../src/server/portfolio.ts)按入口组织首屏数据。总览默认只带近一个月的快照明细和各币种此前最近的可用记录，趋势与归因保留全期。资产首屏不读取组合日历史。收益分析省去日历专用余额明细，直达每日记录或历史区间时按需提供。
2. [组合工作台](../src/ui/portfolio-workspace.tsx)在三个主页面之间复用会话、计价与隐私偏好、刷新协调和实时行情订阅。根布局从 `pad-reporting-currency` Cookie 读取计价币种，缺失或无效时使用 USD。[显示偏好](../src/ui/workbench-display-preferences.tsx)统一驱动顶栏与页面读数，演示模式独立。[实时行情](../src/ui/use-longbridge-realtime.ts)由根布局按标签页持有，已登录工作台注册[订阅版本](../src/server/longbridge-subscription.ts)。设置、账户和组合页复用同一条流，顶栏只订阅状态，业务视图读取批量报价。本地账户标识、平台身份、授权引用或持仓代码变化时清空旧报价并重新订阅，服务端每次心跳复核。退出工作台或锁定时释放连接。总览与收益共享[趋势模块](../src/ui/portfolio-trends.tsx)。[首帧](../src/ui/asset-trend/initial-trend.tsx)和[交互图](../src/ui/asset-trend-chart.tsx)共用曲线数据和纵轴范围。
3. 已登录总览提前请求收益。[工作区预取](../src/ui/portfolio-views.tsx)在页面加载完成或挂载后 500 毫秒两者中较早的时刻发起。第二批快照和日历明细只等脚本请求入队，不等脚本下载完。
4. [客户端](../src/ui/use-portfolio-data.ts)通过[组合接口](../src/app/api/portfolio/route.ts)分批补齐数据。每批核对 `revision`，不一致就整体重读。工作台数据只在当前会话内存中复用，模块级可复用代码加载请求。补齐明细时复用[账本索引](../src/ui/investment-books/portfolio-indexes.ts)。自动账户的[历史走势](../src/app/api/asset-sources/[id]/history/route.ts)按需读取。
5. 保存、采集、上海日期变化或长时间离开后恢复时重新读取。请求被取代或工作台卸载时取消在途读取。预取失败保留已有数据和重试入口，遇到未授权响应锁定工作台。不能用缓存替代身份检查。

## 服务与持久化

- [页面与 HTTP 路由](../src/app/)负责入口、身份与输入边界。[工作区](../src/ui/)负责展示和交互。[领域层](../src/domain/)维护纯计算和数据约束。财务计算不依赖页面状态或外部网络。
- [服务入口](../src/server/composition.ts)按进程复用实例。[生产装配](../src/server/production.ts)连接 SQLite、凭证、插件与服务端口。独立 CLI 各自装配。仅在 `APP_ENV=test` 的 Node 环境，[启动入口](../src/instrumentation.ts)注入[测试工厂](../src/server/testing/composition.ts)，生产装配拒绝注入。显式调用生产装配的运维脚本不受此替身保护。
- [SQLite 数据库](../src/server/persistence/sqlite-database.ts)初始化连接、迁移、校验并收紧权限。各存储共享该连接和事务。常规账本读取可能触发迁移，需要只读快照时走[业务备份存储](../src/server/persistence/sqlite-business-data-store.ts)的读取路径。
- [投资账本服务](../src/server/investment-books.ts)负责事实校验、迁移与更正。生产和测试分别使用 SQLite 与内存适配器。[账本分析](../src/domain/investment-books.ts)和[区间计算](../src/domain/investment-periods.ts)共用同一份生效记录与账户范围。[范围变更](../src/server/valuation-scope.ts)与对应业务写入在同一事务内保存到投资账本的 `scopeChanges`，随账本备份恢复。金额待定时由后续有效观测补齐。[区间索引](../src/domain/valuation-scope.ts)独立累计调整与时间权重，不写入资金记录。

## 写入与恢复

「资产」负责添加、管理账户，「插件市场」负责安装和配置插件。两处共用[账户类型目录](../src/app/api/asset-sources/plugins/route.ts)和[添加页](../src/app/asset-sources/new/page.tsx)，只有可用的账户插件可进入表单。服务端用[连接状态](../src/domain/asset-sources.ts)按插件汇总数量，页面只接收计数。`AssetSource`、`/asset-sources` 和插件协议中的标识沿用存储与接口名称。

[账户预览和确认](../src/server/asset-source-onboarding-http.ts)按账户类型和平台身份核对已有账户，保存前重验授权。新增账户与收益归属登记在同一事务中完成，既有账户更新保留原记录、计入范围和钱包关注选择。凭证由核心管理，平台能力经[插件协议](operations/plugin-development.md#进程协议与动态授权)调用。

观察钱包预览提供资产标识、符号与关注状态。确认时主程序校验所选资产属于该链和本次预览，重验时将关注范围传给插件。变更关注与更新当天已有趋势观测在同一个 SQLite 事务内完成。插件询价、持仓和账本估值共用[关注规则](../src/domain/evm-token-preferences.ts)，未关注的候选仅供管理。

[插件配置接口](../src/app/api/external-services/route.ts)只允许所有者访问。GET 只返回各项的配置状态与验证时间。PUT 只接收单项 `{ service, value }`，由[固定映射](../src/domain/plugin-services.ts)选择对应的官方集成。网络验证相互独立，[存储层](../src/server/credentials/external-service-store.ts)串行提交最新状态，只替换当前项的加密凭证引用与验证时间。验证失败保留原值。

账本和手工余额共用[保存弹窗](../src/ui/financial-record-dialog.tsx)与[结果判定](../src/ui/financial-record-requests.ts)。[写入错误边界](../src/server/investment-book-errors.ts)只转换写入前可识别的校验与业务冲突。读取、迁移、实际落库或响应中断导致结果未知时，保留输入并先核对已存记录，不能提示用户直接重复提交。

删除账户时，在写事务中登记凭证与归档清理任务。清理长桥归档前复核当前账户绑定，在事务内改名隔离，事务外删除。恢复备份时只登记新数据不再引用的旧账户凭证，失败后可重试。详见[备份与恢复](deployment.md#备份与恢复)。

## 刷新与并发

[网页协调器](../src/ui/asset-refresh-coordinator.ts)经[刷新接口](../src/app/api/asset-sources/refresh/route.ts)与[后台采集](deployment.md#后台自动采集)共用[持久化周期](../src/server/persistence/sqlite-refresh-state-store.ts)。

- [同步服务](../src/server/refresh/asset-synchronization.ts)按账户互斥。提交时在同一事务内复核租约、账户身份、连接状态和时间顺序，再更新快照和观测。断开或重新授权撤销旧任务的写入资格，不能让旧结果覆盖新状态。
- 入队和执行时都检查刷新资格。重试不改变批次起点。以较新的尝试和最终结果为准，晚到的进行中状态不能覆盖已结束的批次。离开工作台或锁定时清空待发手动请求。
- 页面实时行情只更新展示。完整读取、价格更新和正式日结各有独立边界，见[观测与历史](../CONTEXT.md#观测与历史)。
