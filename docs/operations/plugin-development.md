# 来源与插件开发

第三方代码会在运行 KanBan 的电脑上执行，可接触授予它的凭证。独立进程不提供安全沙箱。社区收录只表示目录登记，不保证代码经过审核或签名。检查未知实现时使用隔离数据目录和专用只读凭证。

## 接入资产来源

1. 登录后打开「资产 → 添加账户」，也可从插件市场的集成卡片选择「添加账户」。CoinGecko 只提供参考价格。本机的[同花顺](#同花顺只读连接)通过独立的只读授权连接 TZZB MCP，按[接入教程](tonghuashun.md)操作。
2. 按来源填写只读凭证或公开钱包地址。使用长桥时先在运行 KanBan 的机器上检查[连接方式](#长桥连接与行情)。手工来源只需填写名称，在确认页选择资产类别。
3. 核对账户身份、读取范围与[收益归属](../../CONTEXT.md#手工余额与账本归属)。已归属账本的新来源要确认纳入日期。预览失败时先排查权限或连接，确认保存后再查看账户和持仓。
4. 手工来源需要录入首笔余额才计入总览。自动来源可在「来源设置」重新授权或断开。断开保留历史，[永久删除](../../CONTEXT.md#接入与生命周期)会移除来源数据。

## 账户身份

- Binance 取现货账户 UID，OKX 取账户配置的 UID，Bitget 取 Classic 或 UTA 的 userId。每个平台可添加多个不同账户，换密钥、改名称或切区域不产生新身份。UID 缺失、无效或数值精度不可靠时停止添加。早期 Binance 可能把密钥摘要当作 UID，已有 12 位十六进制标识（含纯数字）时无法排除这种情况，暂停新增并保留原数据。
- BIT / Matrixport 仅有手填 UID，当前读取无法证明密钥所属账户。请在平台核对后接入，仅允许一个来源，重新验证需原 Access Key 和原 UID。缺少原绑定时保留历史，不接受无法核实的新密钥。
- 长桥按账户渠道和会员编号核验，见[长桥连接与行情](#长桥连接与行情)。观察钱包按链和规范化地址集合核对，无法读取旧地址时先验证原钱包。手工记录没有外部身份，不按名称合并。CoinGecko 仅供行情。
- 同花顺每个本机实例仅保存一份授权。第三方插件按插件 ID 和插件声明的稳定账户 ID 核对，宿主不能独立证明不同插件对应的真实账户相同。接入前请核对范围。预览与确认时缺少有效标识会拒绝，插件通过 JSON-RPC 错误码 `-32001` 报告无法核实 UID，宿主只展示固定提示。

## 来源分类与安装入口

在「设置 → 插件市场」查看集成、来源和已安装版本。演示模式只允许浏览虚构的官方集成信息。

| 类别 | 从哪里来 | 如何使用 |
| --- | --- | --- |
| 官方集成 | 随应用构建到 `dist/plugins/packages/` | 随应用更新，不能从第三方包覆盖 |
| 社区收录 | [社区目录](../../plugins/registry.json)登记的第三方仓库 | 核对发布者、权限和版本，确认后安装 |
| 外部插件 | 公开的 [GitHub Release](../../src/server/asset-source-plugins/github-source.ts) 或本机 `.tar.gz` 包 | 选择「从 GitHub 安装」或「导入插件包」，预览后确认 |

[安装器](../../src/server/asset-source-plugins/installation.ts)在确认时复核预览绑定的清单、来源和包摘要，校验解包路径与初始化握手后再更新注册表。失败保留原登记。版本、文件指纹和包保存在数据目录的 `source-plugins/`。运行时只加载启用的版本。回滚先校验目标文件和握手。停用、卸载或缺包保留账户和历史，相关同步失败时保留最近成功快照。

## 创建和验证

1. 参考[模板](../../plugins/template/)创建实现。在 [manifest.json](../../plugins/template/manifest.json) 中给出稳定 ID、版本、能力和实际入口。第三方使用未被[官方占用](../../src/server/asset-source-plugins/official.ts)的 `plugin:<名称>`。`description` 描述名称、表单字段与预览范围，密钥字段用 `password`，不接收 HTML 或浏览器脚本。
2. 按[协议](../../plugins/sdk/protocol.ts)用 [serveAssetSourcePlugin](../../plugins/sdk/stdio-server.ts) 实现 `read`、`authorize`、`revalidate`。服务扩展按声明实现受限的 `call`。替换模板的示例供应商逻辑。构建后的 `plugins/<provider>/src/main.mjs` 对应同路径的 `main.ts`。
3. 授权返回稳定账户身份、只读权限、账本归属或明确的未归属状态及首次真实快照。不得用 API Key 或其指纹冒充账户 ID。权限只允许 `account`、`positions`、`market-data`、`public-address`。不得申请交易、划转、提现或签名权限。
4. 金额、数量和汇率用十进制字符串。缺价保留 `null`，覆盖未知或部分支持用 `unknown` 或 `partial` 并说明范围。读取失败不能返回空账户。核对[快照校验](../../src/server/asset-source-plugins/snapshot-validation.ts)和[金额与估值](../../CONTEXT.md#金额与估值)。

### 官方集成

在 `plugins/<provider>/` 提交源码与清单，同步[运行白名单](../../src/server/asset-source-plugins/official.ts)和[官方目录](../../plugins/official.json)的稳定 ID。批量构建跳过 `template/`，拒绝未登记、重复或缺失的集成。构建器禁止引用 `src/server/` 的运行时代码。提交前说明网络请求、权限、账户范围、数据口径、版本与限制，按[贡献指南](../../.github/CONTRIBUTING.md)验证。

| 命令 | 检查对象 |
| --- | --- |
| [`pnpm plugin:build <源码目录> <新输出目录>`](../../scripts/build-source-plugin.mjs) | 单个集成及其静态运行时依赖。源码须在 `plugins/` 下，输出目录不能已存在 |
| [`pnpm plugins:build [新输出目录]`](../../scripts/build-source-plugins.mjs) | 全部官方集成。手动构建要求目标不存在。`pnpm dev` 和 `pnpm build` 的[前置脚本](../../scripts/build-bundled-plugins.mjs)会替换默认生成目录 |
| [`pnpm plugins:verify`](../../scripts/verify-plugins.ts) | 临时构建并逐包校验初始化握手，不访问真实账户。`--built` 仅核验本次已构建的默认产物 |
| [`pnpm plugin list`](../../scripts/source-plugin.ts) | 列出当前构建的官方集成。`available` 等价，第三方安装与版本管理在插件市场完成 |

### 第三方发布与收录

- **本地包**。以构建输出为根打包，顶层必须有 `manifest.json`，清单入口必须位于包内。使用[归档模块](../../scripts/lib/plugin-archive.mjs)的 `packPlugin` 生成 `.tar.gz`。只接受普通文件，压缩包不超过 16 MiB，文件内容合计不超过 64 MiB，最多 4,000 个文件。拒绝越界路径、链接和重复文件。
- **GitHub 安装**。在同一公开 Release 上传 `catalog.json` 及其引用的包。使用 `https://github.com/owner/repo/releases/tag/v1.0.0` 形式的标签页地址。仓库首页或单个附件地址不能用于此入口。
- **目录格式**。[目录校验器](../../src/server/asset-source-plugins/distribution.ts)要求 `format` 和 `protocolVersion` 为 1，`nodeMajor` 匹配应用的 Node 主版本，`repository` 与 `release` 分别是仓库全名和实际标签。`plugins` 含 1 至 100 项，每项提供 `id`、`version`、`label`、`manifest`、`asset`、`size` 和 `sha256`。ID 和版本须与清单一致，包名及 ID 不重复，大小按字节计，摘要为 64 位小写十六进制。
- **申请收录**。向社区目录提交条目，按[登记规则](../../src/server/asset-source-plugins/market-registry.ts)提供 `id`、`label`、`summary`、`publisher`、`repository` 和 `assetSource`，可另附 HTTPS 主页与许可证。登记不授予官方身份。

## 进程协议与动态授权

[插件管理器](../../src/server/asset-source-plugins/manager.ts)通过[宿主](../../src/server/asset-source-plugins/stdio-host.ts)逐行交换 JSON-RPC 2.0 消息。先 `initialize` 核对清单，再按声明调用 `authorization.preview`、`authorization.revalidate`、`assets.read` 或 `extension.call`。stdout 仅用于父子进程间的协议消息，不得转存或回显。凭证与账户数据仅可通过明确授权的协议字段传递。调试信息走 stderr，调试、日志和错误响应均不得包含凭证或账户正文。

插件可在错误响应的 `error.data.retryAfterMs` 传递服务端要求的最短等待毫秒数。宿主只接受非负安全整数，按退避和该值中较长的时间等待，超过剩余预算则停止重试。该值只用于本次调度，不写入诊断记录。

- [来源目录](../../src/app/api/asset-sources/plugins/route.ts)要求所有者登录，按可用性返回表单描述。[接入流程](../../src/server/asset-source-onboarding.ts)临时加密预览材料，对前端隐藏凭证正文和持仓明细。确认时重验账户、权限、范围与初始归属，已有来源重新授权保留原身份。手工来源另按[类别与纳入范围](../../CONTEXT.md#手工余额与账本归属)处理。
- 普通操作用独立进程，默认预算 60 秒，响应缓冲上限 8 MiB，每个普通请求最多反向调用 16 次。超时或取消清理子进程。长桥普通查询和行情订阅各自按需复用插件进程，空闲 11 分钟回收。查询超时仅清理查询进程组。行情连接的共享与释放见[长桥连接与行情](#长桥连接与行情)。
- 凭证通过 stdin 传递，禁止写入命令行或日志。只传允许的语言、时区及代理变量。仅长桥额外获得 `PATH`、`HOME` 和[本机配置](../deployment.md#本机配置)中的长桥 CLI 变量。应用加密密钥、数据库连接和 Node 预加载选项不得交给集成。
- 通用反向调用仅开放 `prices.quote`（USDT、BTC）、资产读取期间的 `credentials.persist` 和清单声明的 `configuration.read`（`coingecko.apiKey`、`rpc.ethereum`、`rpc.bsc`）。长桥额外能力只针对已绑定的长桥来源，核心复核账户与连接状态。同花顺私有回调仅供下述本机连接使用。
- 同一轮普通刷新或正式日结中，宿主通过 CoinGecko 的 `quotes` 一次取得 BTC、USDT 的美元参考价。各来源仍通过 `prices.quote` 按币种读取，保留各自的报价时间。完整报价仅在本轮复用，缺价或失败后允许重试。轮次外仅合并在途请求。

### 同花顺只读连接

通过「资产 → 添加账户 → 同花顺 TZZB MCP」或插件市场的「连接 MCP」进入[接入教程](tonghuashun.md)。[内置插件](../../plugins/tzzb/manifest.json)仅声明 `extension.call`。它用 OAuth 授权码和 PKCE 连接官方 [TZZB MCP](https://tzzb.10jqka.com.cn/mcp)，只申请 `tools.read`。连接成功需要令牌核验和 [MCP 初始化](../../plugins/tzzb/src/mcp.ts)均通过。「验证连接」和命令行核对到此结束。网页授权成功后同步一次，后续可在来源管理或股票账户详情手动同步整份授权。单日贡献只在点选日期后查询。

[插件](../../plugins/tzzb/src/queries.ts)逐页核对当前会话的 `tools/list`（重复游标或超过 11 页则停止），检查工具名、用途、读写提示及参数。允许只有说明的参数，实际只传固定键的字符串。[MCP 协议](https://modelcontextprotocol.io/specification/2025-11-25/schema#toolannotations)的默认提示组合（`readOnlyHint=false`、`destructiveHint=true`）按未提供提示处理，授权始终依赖只读令牌核验。须明确说明读取用途（账户发现也可明确说明选择账户）。重复声明、用途冲突、单独的写入提示或契约不符时不调用。[应用层](../../src/server/asset-source-plugins/tzzb-assets.ts)通过私有回调 `tzzb.plan` 选择查询，每次调用前重新核对本机会话和插件状态。仅支持以下读取，浏览器不能传入上游账户标识或指定任意工具。

| 工具 | 范围 |
| --- | --- |
| `promptAccountSelection` | `scope=all`，发现电脑端已同步账户。仅有分类范围时按声明查询 `stock`、`fund` |
| `queryStockPosition` | 普通、融资融券或手工股票账户，每次只填 `fundKey`、`rzrqFundKey`、`manualId` 中的一项 |
| `queryFundAccount` | 基金账本或爱基金，每次只填 `fundId`、`custId` 中的一项 |
| `queryPnlSummary` | 股票账户从 2010-01-01 至上海当日，一次读取日余额、日盈亏、净值指数和沪深 300 |
| `queryMoneyHistory` | 股票流水首次从 2010-01-01 至上海当日，每页 100 条。已有记录时从上次来源上传日（缺失时用查询截止日）前 7 天重读 |
| `queryDayProfitSummary` | 用户选定已有日盈亏的日期后，重新核对目录与账户身份，仅读取当日贡献，不保存明细 |

[历史查询](../../src/server/asset-source-plugins/tzzb-history.ts)沿用本次目录的单账户选择器，其他选择器传空串。走势不拼接不同基期。走势和流水分别保留读取时的账户币种，明确的账户或币种冲突拒收，切换币种时流水从头读取，不混用旧币种记录。流水无唯一编号，整段替换重叠范围，允许相同行。超过 100 页、翻页中断、页码不一致或重叠日期笔数减少时保留旧流水并标明异常。仅保存展示字段，不保存交易备注。

同源 `x-kanban-tzzb: history` 必须同时提交当前 `x-kanban-revision` 和本机账户 `key`。不带 `day` 仅读取该户加密快照，带 `day` 才使用有效的只读访问权限查询单日贡献，不传续期凭据、不调用资产同步、不更新连接。状态接口不返回历史和流水。

本机已登录所有者可通过同源 `POST /api/asset-sources/tzzb` 加请求头 `x-kanban-tzzb: catalog` 查看工具目录。请求体必须为空。仅使用当前有效的只读访问令牌，分页查询工具声明，不调用工具、不续期、不读写资产快照。

账户与参数映射参考[公开客户端](https://github.com/Nickszy/dsh-wealth/blob/c06dbb1159cd049f022735e36980f63c57744e9e/ths-mcp.mjs)，实际能力以授权后工具声明和返回字段为准。相同选择器的重复记录只查一次，爱基金与基金账本同标识且原名非空相同时，本轮优先爱基金，不跨类型沿用旧余额。重复账户名称、币种、股票市场声明或上传时间冲突时暂停该户读取。标识冲突、工具不支持、持仓不完整或无法校验的范围不做合计。账户从目录消失时，原快照保留为未确认，直到再次发现或更换授权。无回传标识的逐户结果仅供查看，标识不符则丢弃。账户总额和估值口径见[业务规则](../../CONTEXT.md#来源与账户)。

[本机接口](../../src/app/api/asset-sources/tzzb/route.ts)仅接受已登录所有者的同源 POST。[本机策略](../../src/server/asset-source-plugins/tzzb-access.ts)核对 Host、转发头、请求来源及会话登录来源。正式版还要求[本机启动器](../../scripts/run-local-next.mjs)标记网页进程的监听端口。Passkey 取验证过的来源，备用登录须在 10 秒内通过[随机回环端口](../../src/server/auth/loopback-session.ts)返回一次性挑战。浏览器与授权回调须在同一台电脑。外部 HTTPS 入口、跨端口请求和演示页不能访问连接。

[本机连接服务](../../src/server/asset-source-plugins/tzzb-sync.ts)使用各实例的 `PAD_SECRET_ENCRYPTION_KEY` 加密保存 OAuth 凭证和本次授权的归一化快照。正式版使用 `KANBAN_DATA_DIR/tzzb-3001/authorization.json`，开发版使用 `KANBAN_DATA_DIR/tzzb-local/authorization.json`。服务启动、查看状态、关闭页面和常规刷新均不连接远端。重启后可读取上次快照。断开暂停整份授权的验证、续期与同步，保留凭证及全部快照。恢复不发起读取，已过期或被阻止使用的授权需要重新授权。重新授权成功时替换旧快照。

- [插件](../../plugins/tzzb/src/preview.ts)在 `127.0.0.1` 随机端口接收回调。授权码不经过 KanBan 路由，令牌不返回浏览器。每次建立连接前通过 introspection 核验访问令牌有效、仅有 `tools.read` 且未过期。开发版和正式版网页均以 `KanBan TZZB` 注册。同花顺的动态客户端注册接口不接受 `scope` 字段。在授权和续期请求中明确指定 `tools.read`，注册响应如返回范围也须与之相符。新连接和重新授权默认只注册 `authorization_code`。仅在用户勾选「允许自动续期」且部署允许时额外注册 `refresh_token`。两种方式均需确认资产同步。意外收到续期凭据或令牌核验失败时不保存、不连接，尝试撤销本次签发的令牌并核验失效。
- 设置 `KANBAN_TZZB_MANUAL_ONLY=1` 后禁止申请和使用可续期授权，已保存的可续期授权可断开、删除或重新申请短期授权。独立命令行核对使用不同的名称，便于撤销时区分。
- [官方授权元数据](https://tzzb.10jqka.com.cn/.well-known/oauth-authorization-server)声明支持续期。[RFC 7662 §2.2](https://datatracker.ietf.org/doc/html/rfc7662#section-2.2)允许核验响应省略 `scope`。首次保存、续期前及换发后，刷新令牌必须有效且明确返回未过期的 `exp`。仅对刷新令牌允许省略 `scope`，此时无法独立确认刷新令牌的全部权限。字段存在时必须严格等于 `tools.read`，空值、格式异常或附加权限均拒绝。
- 刷新令牌仅用于官方授权服务，不发送给 MCP。[每次续期](https://datatracker.ietf.org/doc/html/rfc6749#section-6)显式限定 `tools.read` 和 TZZB MCP 资源，授权范围与资源绑定由[授权服务器负责](https://www.rfc-editor.org/rfc/rfc9700.html#section-4.14.2)。首次兑换必须明确返回 `tools.read`。换发响应若提供范围也须与之相符。首次和换发后的访问令牌均须独立核验通过，缺少只读范围时不保存新授权、不连接 MCP。
- 兑换和续期前通过私有回调 `tzzb.exchanging` 保存中断标记。写标记后和连接 MCP 前通过 `tzzb.authorized` 重新核对本机会话及插件状态。仅此插件可通过 `tzzb.save` 保存凭证。首次连接和重新授权均在验证通过且本机会话仍有效时原子保存。重新授权成功后尝试撤销旧授权。续期时先保存轮换后的凭证再验证 MCP，避免重复使用已消耗的令牌。核验被替换的令牌是否失效，未确认时保留待核对标记，不对可能关联新凭据的旧值自动发起撤销。
- 两次确认永久删除后，清除整份授权的本机快照，申请撤销刷新令牌和访问令牌，移除本机凭证。结果未确认时保留待核对标记。中断后仍需在同花顺「已授权应用」核对。

#### 独立命令行核对

[命令行入口](../../scripts/tzzb-preview.ts)单独构建临时插件，不启动 KanBan 或打开数据目录。入口有效期 30 分钟。凭证只保留在进程内存中，验证范围与网页一致。

| 命令 | 同花顺连接名 | 生命周期 |
| --- | --- | --- |
| `pnpm tzzb:preview` | `KanBan TZZB Preview` | 使用随机端口，验证一次后申请撤销并退出 |
| `pnpm tzzb:preview --observe` | `KanBan TZZB Sync Check` | 使用空闲的本机 3000 端口，授权后释放。输入 `check` 验证连接并按需续期，`end` 结束并申请撤销，最长 24 小时 |

## 各来源的估值边界

| 来源 | 容易误算的情况 |
| --- | --- |
| [长桥](../../plugins/longbridge/src/longbridge-connections.ts) | 账户净资产、行情调整和逐日美元金额按不同时间口径处理。不要将现金和持仓再次加到总额上 |
| [Binance](../../plugins/binance/src/binance.ts) | Funding 的 `EQ_*` 仍属于原平台。仅在 Stocks 订单数量守恒时计算含买入费用的剩余加权成本。Spot 成交与当前报价不能替代成本，缺价保留数量 |
| [OKX](../../plugins/okx/src/okx.ts) | 平台总额与明细覆盖分别解释。Trading Bot 按币种汇总 `stgyEq`，不能推断逐策略明细 |
| [Bitget](../../plugins/bitget/src/bitget.ts) | Classic 只汇总全账户总览中的现货、资金、理财、机器人与合约。Earn 按申购币种汇总，活期、定期和 Cash+ 分开核对，不把持仓再加到总额。账户未单列 Cash+ 时查最新凭证流水的 `balance`，空流水查单币余额。凭证按 1:1 USDT 估算。明细无法核对时标记部分覆盖，总额明显漏项时拒绝本次快照。UTA 用账户或独立持仓的美元估值，无法排除理财重复、存在合约仓位或挂单时拒绝读取 |
| [BIT / Matrixport](../../plugins/bit/src/bit.ts) | Wallet 和 Balance+ 用独立 Prices 估值，不调用交易 RFQ。DCP 使用美元总头寸 `total_position`，订单只解释明细。明细失败仍可保留已取得的总头寸 |
| [Ethereum 与 BNB 观察钱包](../../plugins/evm/src/ethereum.ts) | 只读公开地址。发现与询价分离，默认关注原生 ETH 或 BNB，其他代币只按[明确关注](../../CONTEXT.md#金额与估值)的链和合约地址询价并计入。未关注的代币不影响完整性；已关注但缺价或余额未知时保留数量，不按零处理。专用协议仓位独立读取，读取失败标记未知或部分覆盖 |

Lido 排队中的未领取申请用申请量，可领取时用检查点和 `getClaimableEther` 取得 ETH，已领取不再估值。Lista 即使 `slisBNB` 余额为零也检查申请，按 `uuid` 区分，用链上 BNB `amount` 估值，预计日期不表示已可领取。

### 长桥连接与行情

- 长桥仅通过 CLI 连接。检测和登录发生在服务所在机器。已登录可直接预览，未登录可用一次性授权码。预检查和登录过程互斥，不自动安装或替换账户。
- 升级前使用 CLI 或双通道的来源沿用原账户绑定。仅用 SDK 的来源保留历史，需在原来源中用 CLI 重新连接同一账户。升级不会删除钥匙串中的旧凭证。
- 从业务备份恢复的 CLI 来源，请登录原账户并在原卡片上重新连接。系统会核对原账户编号。若早期来源只留下钥匙串引用，且没有可核实的账户身份，请保留原卡片，先从可信备份中核对原绑定。身份不明的旧来源仍计入资产时，系统会阻止重复添加。
- 交易日历与市场基准使用当前 CLI 登录账户所对应的有效来源。资产、指数、证券 K 线和日结通过 CLI 读取，核对账户身份后才采用结果。读取失败时保留上次快照。行情推送只证明报价可用，资产已同步须以完整快照成功保存为准。
- 同一网页服务内，已核验的同一 CLI 账户共用一个实时行情 `serve`。每个标签页在已登录工作台内共用一条 SSE。[范围接口](../../src/app/api/asset-sources/stream/scope/route.ts)按当前会话、来源绑定和已授权持仓生成范围。[行情流](../../src/app/api/asset-sources/stream/route.ts)独立核验请求，范围不符时拒绝订阅。数据版本变化后推送前复核，空闲时随心跳复核，失效后关闭并重新读取范围。选择器不授予权限，URL 不放明文账户和持仓。页面按来源分别合并报价。
- 每个标的由首个订阅者触发订阅，最后一个订阅者离开时退订。全部退出时直接关闭行情进程。新进程完成身份复核后才订阅，重连时只恢复当前并集。运行中每 15 秒复核账户和来源绑定，发现登录变更后清空旧缓存。长桥插件从 2.0.1 起随身份检查通过同一个 `serve` 的 `initialize` 读取方法列表，超时则重新连接。来源绑定复核后向宿主发送不含账户数据的存活信号。行情进程连续 45 秒没有响应时，宿主关闭该进程，工作台重新订阅。休市没有报价不会触发此超时。历史 K 线仍使用独立查询连接。
- 长桥插件 2.0.2 的行情进程遇到暂时错误，按 1、2、4、8、16、30 秒退避，之后保持 30 秒。订阅就绪或最后一位订阅者退出时清零。在进程自动恢复期间，网页保持 SSE。范围读取失败、网页流中断或插件结束订阅时，网页按 3、6、12、24、30 秒重新核验范围和订阅，间隔上限 30 秒。明确的身份核验异常或 CLI 缺失需先检查连接环境。
- 「重试连接」只重新核验行情范围并订阅，可提前唤醒共享进程等待中的一次重试，复用进行中的连接。不会重启网页服务、触发资产同步、发起登录或交易。身份改变时清除旧报价。
- 市场对比用历史指数日 K。服务端按上海日期和连接身份合并请求、顺序读取指数，不缓存失败或空结果。请求仍核对会话与来源，跨日、锁定或来源身份变化后不能沿用旧的客户端缓存。

### 长桥逐日资产

[长桥集成](../../plugins/longbridge/src/market-close.ts)使用当前已绑定的 CLI 只读查询美港交易日历、JSON 日结单和常规时段不复权日线。读取前后都核对账户。加密 PDF 和无法确认归属的结单不参与校准。仅支持单一港元汇总、结单内有唯一美元兑港元汇率且现金与市值能核对净值的整户结单。美元按单内汇率折至美分，港币用结单原额，人民币只用对应趋势保存的历史汇率。平台收益分析、成交额和持仓明细均不参与净值加总。

复用[正式日结时刻](../../src/domain/formal-settlement-schedule.ts)，按纽约当地交易日和半日市判断收盘。美东 13 时起可查美股日历，普通交易日等到 16 时，休市日不查结单。仅当已收盘且到了可能的香港出单日时才查结单列表。香港出单日须落在该场美股结束后、下一场结束前对应的香港交易日内。美股成交日期必须一致，无成交时用结单美股收盘价与常规日线唯一匹配，无法区分的交易日保留原记录并标待结算。交收日只供核对。休市不生成收盘估值。

在已构建的副本中设置绝对路径 `KANBAN_DATA_DIR`，先备份并在隔离副本核对。运行 [管理命令](../../scripts/longbridge-market-close.ts) 时要求实例只有一个长桥来源。

- `pnpm longbridge:close enable YYYY-MM-DD` 核对 CLI 和已确认的美股成员后启用。实际范围受首日、账本期初与唯一已确认来源的计入区间共同限制。
- `pnpm longbridge:close run` 执行一轮。网页刷新响应后和后台共用[补取任务](../../src/server/asset-sources/longbridge-daily-assets.ts)，每轮最多七日，限时 45 秒。读取失败五分钟后重试，近七日未出单每十五分钟重查、已确认每六小时复核。较早缺口每周重查，较早日结每三十天复核。
- `pnpm longbridge:close status` 查看启用状态、已确认范围、待结算日期和下批计划。`pnpm longbridge:close disable` 撤销在途写入并恢复原读数，保留归档。

[写事务](../../src/server/persistence/sqlite-longbridge-daily-assets.ts)复核租约、连接与计入区间。按来源和交易日在 SQLite 独立保存结单摘要、日期证据、金额、汇率和历次修订，不存文件键或成交明细。首次基准、原趋势、导入原件、资金和组合正式日结均不改写。只在读取时校准历史，不为缺少组合观测的日期补造组合快照。结单归档随 SQLite 备份，业务 JSON 备份不含本机日结，恢复后需重新启用。永久删除来源时清除归档。

## 排查接入失败

先确认所选来源的官方包已构建或第三方版本已启用。再分别核对[本机网络和代理](../../scripts/local-network-environment.mjs)、公开接口、账户授权与产品范围。新进程会重新探测本机代理。公开接口可达不能证明账户读取成功。反馈时仅附脱敏错误、集成版本与操作步骤，涉及凭证或安全问题请[私下报告](../../.github/SECURITY.md)。
