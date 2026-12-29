# 架构与数据流

KanBan 由 Next.js 工作台、本机服务和独立的来源插件组成。网页版和后台采集可在不同进程运行，通过同一实例的 SQLite 协调。业务含义见[业务规则](../CONTEXT.md)，部署条件见[运行与维护](deployment.md)。

## 页面与身份边界

| 入口 | 数据范围与行为 |
| --- | --- |
| [总览](../src/app/page.tsx) `/` | 先区分演示、锁定与已登录状态。登录后按区间查看资产变动和来源分布，可从快照进入对应日期的来源 |
| [资产](../src/app/assets/page.tsx) `/assets` | `source` 指定来源，`day` 定位历史日期。历史视图不拿当前持仓填缺口 |
| [收益](../src/app/performance/page.tsx) `/performance` | 默认全部账本。`view=records` 查看每日记录，`view=manage` 跨日期核对、导入、更正或作废生效记录 |
| [会话](../src/app/conversations/page.tsx) `/conversations` | 桌面端按需搜索和切换本机会话，可在会话页或悬浮窗继续提问 |
| [来源](../src/app/asset-sources/page.tsx) `/asset-sources` | 对账、[新增](../src/app/asset-sources/new/page.tsx)、[重新授权](../src/app/asset-sources/[id]/reauthorize/page.tsx)与[来源设置](../src/app/asset-sources/[id]/page.tsx)分开。钱包另有[代币范围](../src/app/asset-sources/[id]/settings/page.tsx) |
| [设置](../src/app/settings/page.tsx) `/settings` | 默认显示偏好。`view=security`、`view=data`、`view=assistant`、`view=plugins` 分别读取安全、数据与维护、模型设置、插件市场所需信息。[历史覆盖旧入口](../src/app/data-health/page.tsx)登录后跳转到 `/settings?view=data#history-coverage` |

[工作台导航](../src/ui/workbench-navigation.ts)定义主要入口和快捷命令。`/?mode=demo` 与 `/settings?view=plugins&mode=demo` 在读取所有者服务前返回虚构示例。独立[介绍页](../landing/index.html)使用自己的静态数据。三者都不能以演示参数绕过真实接口的鉴权。

## 首屏与跨页切换

[根布局](../src/app/layout.tsx)用 Suspense 隔开客户端接管过程。[首页入口](../src/ui/dashboard-entry.tsx)分离登录、演示和已登录工作台。接管前的普通导航只保留[最后一个目标](../src/ui/initial-portfolio-navigation.tsx)，超时沿原链接访问。直接进入任一受保护页面仍须服务端验证会话。

1. [服务端读取](../src/server/portfolio.ts)按入口组织首屏数据。总览默认只带近一个月的快照明细和各币种此前最近的可用记录，趋势与归因保留全期。资产首屏不读取组合日历史。收益分析省去日历专用余额明细，直达每日记录或历史区间时按需提供。
2. [组合工作台](../src/ui/portfolio-workspace.tsx)在三个主页面之间复用会话、计价与隐私偏好、刷新协调和实时行情订阅。总览与收益共享[趋势模块](../src/ui/portfolio-trends.tsx)。[首帧](../src/ui/asset-trend/initial-trend.tsx)和[交互图](../src/ui/asset-trend-chart.tsx)共用曲线数据和纵轴范围。
3. 已登录总览提前请求收益。[工作区预取](../src/ui/portfolio-views.tsx)在页面加载完成或挂载后 500 毫秒两者中较早的时刻发起。第二批快照和日历明细只等脚本请求入队，不等脚本下载完。
4. [客户端](../src/ui/use-portfolio-data.ts)通过[组合接口](../src/app/api/portfolio/route.ts)分批补齐数据。每批核对 `revision`，不一致就整体重读。工作台数据只在当前会话内存中复用，模块级可复用代码加载请求。补齐明细时复用[账本索引](../src/ui/investment-books/portfolio-indexes.ts)。自动来源的[历史走势](../src/app/api/asset-sources/[id]/history/route.ts)按需读取。
5. 保存、采集、上海日期变化或长时间离开后恢复时重新读取。请求被取代或工作台卸载时取消在途读取。预取失败保留已有数据和重试入口，遇到未授权响应锁定工作台。不能用缓存替代身份检查。

## 服务与持久化

- [页面与 HTTP 路由](../src/app/)负责入口、身份与输入边界。[工作区](../src/ui/)负责展示和交互。[领域层](../src/domain/)维护纯计算和数据约束。财务计算不依赖页面状态或外部网络。
- [服务入口](../src/server/composition.ts)按进程复用实例。[生产装配](../src/server/production.ts)连接 SQLite、凭证、插件与服务端口。独立 CLI 各自装配。仅在 `APP_ENV=test` 的 Node 环境，[启动入口](../src/instrumentation.ts)注入[测试工厂](../src/server/testing/composition.ts)，生产装配拒绝注入。显式调用生产装配的运维脚本不受此替身保护。
- [SQLite 数据库](../src/server/persistence/sqlite-database.ts)初始化连接、迁移、校验并收紧权限。各存储共享该连接和事务。常规账本读取可能触发迁移，需要只读快照时走[业务备份存储](../src/server/persistence/sqlite-business-data-store.ts)的读取路径。
- [投资账本服务](../src/server/investment-books.ts)负责事实校验、迁移与更正。生产和测试分别使用 SQLite 与内存适配器。[账本分析](../src/domain/investment-books.ts)和[区间计算](../src/domain/investment-periods.ts)共用同一份生效记录与来源范围。

## 资产助手

[根布局的助手容器](../src/ui/assistant/root.tsx)只在已认证工作台显示，打开时才加载聊天模块。悬浮窗和会话页共用[对话状态](../src/ui/assistant/workspace.tsx)，仅切换挂载位置。[会话管理](../src/ui/assistant/use-conversations.ts)为每段会话创建独立的 AI SDK Chat，界面只订阅当前流，切走时继续接收后台回答。表格直接取自本轮工具回执。模型可以生成出入金和估值草稿，不能执行写入。[接口](../src/app/api/assistant/)使用所有者会话和同源写入检查。浏览器提交本次问题、会话标识、轮数、服务连接版本、模型 ID、跨服务历史选择及计价币种。服务端从 SQLite 读取可信上下文，不接受浏览器伪造的历史或工具结果。

[Agent](../src/server/assistant/chat.ts)用 AI SDK 驱动受限工具调用，前端只接收正文和可核对的执行事件。登录失效中止请求。[财务查询](../src/server/assistant/portfolio.ts)按需读取持仓或已有账本，复用持仓分组、估值、区间收益和汇率口径。[存储](../src/server/persistence/sqlite-assistant-store.ts)在完成时检查版本和轮次并追加完整问答。各模型服务独立保存密钥引用。配置修订号用于防止并发覆盖，连接版本在更改地址或密钥时更新。切换模型不改变连接版本。每轮以发送时选定的连接和模型为准，业务备份不含模型设置、偏好、会话、提醒或新采集的持仓明细表。

引用回答时浏览器只提交 `replyTo` 标识。服务端按连接版本计算连续上下文起点，校验目标角色、轮次和卡片状态，按[对话数据范围](../CONTEXT.md#身份与隐私)截取文字。

[回答编排](../src/server/assistant/reply.ts)在模型解读前，按本轮已完成的只读回执列出可选视图。模型在正文中选择表格、图表或卡片，服务端只接受列表内的选择，每份回执最多采用一次。AI SDK 按顺序发送正文片段和 `data-view`，后者用 ID 引用本轮 `data-step`，不接收模型提供的组件属性、金额或操作。组件前必须已有正文，同一模型步骤只采用一个组件；用户点名多个组件时，后续步骤继续写下一段再展示下一项，不能用文末统一补充代替阅读顺序。用户用“文字、表格、文字、卡片”复述期望顺序时只校准顺序，不增加重复组件。模型漏取点名组件时，服务端只补执行无需额外参数的同一轮只读工具，再恢复正文编排。明确“只用文字、不要表格或卡片”时停止组件入口；“不要提前、不要集中在末尾”等顺序要求不等于纯文字。流水、历史持仓和趋势查询使用本机摘要供模型解读，无需单独请求模型排版。趋势工具另外向模型提供由同一观测序列计算的首尾、最高、最低和相邻完整观测变化，缺日不能改写成单日变化。记账确认独立处理。

流式 Markdown 补全只作用于当前渲染，不改写原文。上游解读截断时，已有只读查询结果则用 AI SDK 的 `reset-step` 撤回未完成的文字与视图，保留回执和未完成原因。没有有效回执时，失败的问答不追加到历史。只有本机追加成功才发送完成标记。浏览器与本机断线时，客户端可按回答 ID 核对已保存的会话。

`assistant_conversation_settings` 按会话独立保存标题、置顶和归档状态。会话接口每次 PATCH 仅修改一个字段，删除时与问答同事务移除。搜索用 POST 提交关键词，只查标题、问题和按顺序拼接的各段回答正文，返回最近的命中轮次和片段。历史重放直接读取已保存的有序片段，不重复调用模型或查询资产。

[工具注册](../src/server/assistant/tools.ts)中的每项定义提供工具工厂和 `shortcuts`。一项工具可声明多个有唯一标识的用法，空数组表示不展示。设置接口只投影菜单信息和欢迎页提问。长期偏好和报告入口只在本机处理。

普通对话由模型选择获准的工具。显式选择 `/` 功能时，服务端以注册表核对标识，[校验输入](../src/shared/assistant-input.ts)后按标签顺序调用所选只读工具。多项查询共享引用范围和本轮资产读取，独立显示回执或缺失原因。模型只解读按工具输出规则处理过的数据，不能追加调用。记账标签单独生成一笔新的待确认卡，不能混用查询、继承上一张草稿或代替确认。

[对象引用](../src/server/assistant/references.ts)在打开 `@` 菜单时才从所有者接口读取。问题由文本、功能标识和不透明引用键组成，服务端按当前来源和持仓分组重新解析。无法定位或范围冲突时停止请求。账户筛选先于总额计算，持仓筛选后于总额计算。历史问题正文保留可传给模型的称呼，展示名、图标和引用键保存在本机消息元数据中。

比较多个当前持仓时，[标的解析](../src/shared/assistant-input.ts)按提问顺序识别别名和代码、去重，使用同一份快照与分母。未找到或无法唯一匹配的标的单列缺口。价格试算、行情和历史持仓的指定标的查询一次只处理一个。

- [记账工具](../src/server/assistant/funding.ts)结合当前问题和上一张待确认卡核对字段，金额保留十进制原文。[快捷追问](../src/server/assistant/suggestions.ts)随同一次回答生成，单独存为消息数据，过滤无效内容。模型未提供可用追问时，按可用的工具回执或保存后的账本补充查询。点击后按新问题重新查数。
- [卡片确认接口](../src/app/api/assistant/conversations/[id]/funding/route.ts)仅允许所有者同源提交。确认时在同一 SQLite 写事务内核对最新卡片、模型连接版本、待保存状态和重复流水，复用投资账本的日期、金额和期初校验。[确认逻辑](../src/server/assistant/decision.ts)只从已保存的草稿取目标，校验原记录是否仍生效，拒绝旧卡和重复提交。新增或更正账本记录以回答 ID 作为新标识。A 股手工余额按原账户和日期更新。回执链接按记录 ID 或手工账户和日期定位收益页的原记录。写入与更新回执同时提交。取消只核对本机会话中最新的待确认卡并更新卡片状态，不依赖模型连接，不改账本。
- [记录查询](../src/server/assistant/records.ts)只读收益账本和手工证券来源。同步原件不能通过助手覆盖。手工账户名只在所有者界面显示，不会作为工具数据发给模型。[历史持仓](../src/server/assistant/history.ts)读取已核验身份和文件摘要的本地长桥结单、正式日结及按来源和上海日期存储的持仓明细。相同日期只保留较新的成功采集，移除来源级联删除。持仓明细不改变历史总额。
- [图表](../src/server/assistant/chart.ts)复用总览的来源覆盖和收益页的区间计算。流水、估值、历史持仓明细和图表在本机按工具结果生成摘要，明细翻页不改变合计。估值不累加，资金按原币分别汇总。图表保留缺失点并标注沿用的估值或汇率。公开市场查询经过[长桥只读插件](../plugins/longbridge/src/public-market.ts)或参考价服务，仅开放明确指定的代码和查询种类。
- [报告与提醒](../src/server/assistant/bulletins.ts)在已启用时按需运行。写入前检查偏好版本，并以类型与上海日期去重。前台与后台同时检查也只保留一份。

## 写入与恢复

来源接入先预览、再重验。新建来源与收益归属登记在同一事务中完成，已有账户沿用已保存的计入范围。凭证由核心管理，供应商能力经[插件协议](operations/plugin-development.md#进程协议与动态授权)调用。

账本和手工余额共用[保存弹窗](../src/ui/financial-record-dialog.tsx)与[结果判定](../src/ui/financial-record-requests.ts)。[写入错误边界](../src/server/investment-book-errors.ts)只转换写入前可识别的校验与业务冲突。读取、迁移、实际落库或响应中断导致结果未知时，保留输入并先核对已存记录，不能提示用户直接重复提交。

删除来源时，在写事务中登记凭证与归档清理任务。清理长桥归档前复核当前账户绑定，在事务内改名隔离，事务外删除。恢复备份时只登记新数据不再引用的旧来源凭证，失败后可重试。详见[备份与恢复](deployment.md#备份与恢复)。

## 刷新与并发

[网页协调器](../src/ui/asset-refresh-coordinator.ts)经[刷新接口](../src/app/api/asset-sources/refresh/route.ts)与[后台采集](deployment.md#后台自动采集)共用[持久化周期](../src/server/persistence/sqlite-refresh-state-store.ts)。

- [同步服务](../src/server/refresh/asset-synchronization.ts)按来源互斥。提交时在同一事务内复核租约、来源身份、连接状态和时间顺序，再更新快照和观测。断开或重新授权撤销旧任务的写入资格，不能让旧结果覆盖新状态。
- 入队和执行时都检查刷新资格。重试不改变批次起点。以较新的尝试和最终结果为准，晚到的进行中状态不能覆盖已结束的批次。离开工作台或锁定时清空待发手动请求。
- 页面实时行情只更新展示。完整读取、价格更新和正式日结各有独立边界，见[观测与历史](../CONTEXT.md#观测与历史)。
