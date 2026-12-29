# 来源与插件开发

第三方代码会在运行 KanBan 的电脑上执行，可接触授予它的凭证。独立进程不提供安全沙箱。社区收录只表示目录登记，不保证代码经过审核或签名。检查未知实现时使用隔离数据目录和专用只读凭证。

## 接入资产来源

1. 登录后打开「资产 → 新增来源」，也可从插件市场的集成卡片选择「添加账户」。CoinGecko 只提供参考价格。本机开发版的[同花顺](#同花顺只读连接)通过独立的只读授权连接华林证券，按[接入教程](tonghuashun.md)操作。
2. 按来源填写只读凭证或公开钱包地址。使用长桥时先在运行 KanBan 的机器上检查[连接方式](#长桥连接与行情)。手工来源只需填写名称，在确认页选择资产类别。
3. 核对账户身份、读取范围与[收益归属](../../CONTEXT.md#手工余额与账本归属)。已归属账本的新来源要确认纳入日期。预览失败时先排查权限或连接，确认保存后再查看账户和持仓。
4. 手工来源需要录入首笔余额才计入总览。自动来源可在「来源设置」重新授权或断开。断开保留历史，[永久删除](../../CONTEXT.md#接入与生命周期)会移除来源数据。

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

- [来源目录](../../src/app/api/asset-sources/plugins/route.ts)要求所有者登录，按可用性返回表单描述。[接入流程](../../src/server/asset-source-onboarding.ts)临时加密预览材料，对前端隐藏凭证正文和持仓明细。确认时重验账户、权限、范围与初始归属，已有来源重新授权保留原身份。手工来源另按[类别与纳入范围](../../CONTEXT.md#手工余额与账本归属)处理。
- 普通操作用独立进程，默认预算 60 秒，响应缓冲上限 8 MiB，每个普通请求最多反向调用 16 次。超时或取消清理子进程。长桥复用进程保留 OAuth 状态和行情流，空闲 11 分钟回收，取消订阅不结束其他请求。
- 凭证通过 stdin 传递，禁止写入命令行或日志。只传允许的语言、时区及代理变量。仅长桥额外获得 `PATH`、`HOME` 和[本机配置](../deployment.md#本机配置)中的长桥 CLI、OAuth 变量。应用加密密钥、数据库连接和 Node 预加载选项不得交给集成。
- 通用反向调用仅开放 `prices.quote`（USDT、BTC）、资产读取期间的 `credentials.persist` 和清单声明的 `configuration.read`（`coingecko.apiKey`、`rpc.ethereum`、`rpc.bsc`）。长桥额外能力只针对已绑定的长桥来源，核心复核账户与连接状态。同花顺私有回调仅供下述开发版连接使用。

### 同花顺只读连接

[同花顺接入教程](tonghuashun.md)说明手机同步、电脑查看、授权和核对步骤。在本机开发版登录后选「资产 → 新增来源 → 同花顺」，或通过插件市场的「添加账户」进入[连接页](http://localhost:3000/asset-sources/tzzb)。已连接的账户从「管理连接」进入，无需再次授权。该入口沿用来源接入步骤，使用独立的只读连接，不经过通用来源保存接口。

同花顺授权名为 `KanBan TZZB Local`，只请求 `tools.read`。授权覆盖电脑端全部已同步账户。插件先查询账户列表，再查询唯一可识别的华林普通账户。若只列出一个未标注券商的普通账户，用户需先确认它属于华林证券。首次持仓核对成功后加密保存授权和账户绑定，持仓与资金只留在服务进程内存。

[本机接口](../../src/app/api/asset-sources/tzzb/route.ts)只接受开发版所有者从 `http://localhost:3000` 发起的同源 POST。演示页无入口。[内置插件](../../plugins/tzzb/manifest.json)仅声明 `extension.call`，在独立进程中通过 OAuth 授权码和 PKCE 连接同花顺官方 MCP 服务 `https://tzzb.10jqka.com.cn/mcp`。回调由插件在 `127.0.0.1` 随机端口接收，授权码不经过 KanBan 路由，令牌不返回浏览器。仅此插件的持久连接能通过 stdio 私有回调 `tzzb.save` 保存凭证，续期时另可调用 `tzzb.renewing`。连接不新增持久化来源，不写来源快照、账本或采集任务。

[本机同步服务](../../src/server/asset-source-plugins/tzzb-sync.ts)使用开发实例的 `PAD_SECRET_ENCRYPTION_KEY`，将授权独立加密保存在 `KANBAN_DATA_DIR/tzzb-local/authorization.json`。首次在访问令牌到期后复查。此后按北京时间周一至周五 09:00 至 16:00 每 15 分钟、其余时段每小时读取一次。关闭网页不影响服务。开发服务停止时不运行，[重启](../../src/instrumentation.ts)后会读取有效连接并重新查询。网页查看仍需 KanBan 本机登录。

- 「重新读取」和后台读取共用同一个进行中的请求。读取时核对账户与权限，需要时才换取访问令牌。官方授权页说明授权有效期为 30 天，到期需再次确认。页面上的截止时间取同花顺实际报告的刷新令牌到期时间。换取访问令牌不会替代到期确认。
- 发送刷新请求前在文件锁内标记正在续期，新凭证先替换旧凭证，再查询持仓。进程中断导致轮换结果未知时暂停，不重用可能已消耗的凭证。账户不匹配、授权失效或续期结果未确认时，直接点「重新授权」。
- 首次连接和重新授权都由 KanBan 发起单次 OAuth 请求，直接打开同花顺确认页。重新授权时，本机把原账户标识通过私有通道传给插件，在查询持仓前检查账户身份。凭证和核对通过的持仓一起回传，主机验证账户、字段和时间后才原子替换本机授权，再请求撤销旧授权。用户取消、账户不匹配或数据回退时保留原连接，原授权已失效时继续暂停。官网管理页仅用于检查数据时间及撤销情况。
- 一般查询失败约 5 分钟后重试。新结果缺失原有同步时间、时间回退或核对失败时，保留上次通过核对的数据。「同花顺同步于」表示[上次从券商取数的时间](https://tzzb.10jqka.com.cn/faq.html)，「KanBan 读取于」只表示查询时间。北京时间跨日后，若最近一次读取仍返回前一天或更早的券商数据，账户标为待更新。该来源独立读取，常规全量刷新无法触发券商同步。
- 「断开连接」停止定时读取，尝试撤销两种令牌并检查失效，删除本机授权和内存结果。若提示未确认撤销，在同花顺「已授权应用」检查并撤回对应连接。

仅当 A 股账本下恰好只有一个来源、它是未断开的手工证券来源且展示名称为「A股」时，[当前页面](../../src/domain/tzzb-holdings.ts)才用已核对且有同步时间的结果替换原行。沿用原来源标识，以「同花顺」为展示名，按证券筛选，以 `totalAsset` 为当前总额的基准。股票市值、可用资金和原手工金额不再叠加。断开、尚无有效数据或匹配不唯一时沿用原有来源。历史快照和收益页始终使用原有数据，演示、未登录及非本机开发入口不加载该连接。

总览、资产和来源对账打开时，[行情流](../../src/app/api/asset-sources/stream/route.ts)通过现有长桥连接订阅能识别的沪深股票、ETF 和[深市 LOF](https://docs.static.szse.cn/www/lawrules/service/fund/W020240619367937222417.pdf#page=14)。使用 CLI 或 CLI 优先的连接，沿用原有通道切换策略。服务端只把已核对持仓的行情代码加入订阅，不接受浏览器指定的证券列表。页面关闭后停止订阅，同花顺读取频率不变。

[页面估值](../../src/ui/tzzb-sources.ts)按每项持仓的数量乘长桥报价计算市值，将新市值与同花顺原市值的差额加到总市值和总资产上。数量、成本、可用资金和券商同步时间保持原值。缺价、无效报价、行情时间早于券商同步时间或无法识别证券时，该项保留同花顺估值。「管理连接」页始终展示同花顺原始结果。行情不写入持久化快照或收益账本。

同花顺持仓详情复用[长桥行情图](../../src/ui/holding-candlestick-chart.tsx)。[历史行情接口](../../src/app/api/asset-sources/%5Bid%5D/candles/route.ts)与行情流[共用持仓和连接校验](../../src/server/asset-sources/tzzb-market-data.ts)，仅在所有者已登录的本机 3000 同源请求中允许查询匹配账户当前持有的证券。默认显示日 K，预读近五日走势，其余周期按需加载。图表展示证券自身的未复权价格，不从当前持股数推算过去的账户资产或收益。

| 查询 | 页面口径 |
| --- | --- |
| `promptAccountSelection` | 仅从 `fund_key` 选择普通账户。同步时间取 `lastSyncTime`，按北京时间显示。缺失时不以请求时间代替 |
| `queryStockPosition` 账户 | 总资产、总市值、可用资金分别取 `totalAsset`、`totalMarketValue`、`availableFunds`。不推算现金余额 |
| `queryStockPosition` 持仓 | 显示证券名称、代码、持有数量、成本价、现价、持有盈亏和市值。占总资产按该证券市值除以账户总资产计算。未使用口径待核的 `closeProfit` 和 `closeRate` |

仅展示正数量持仓。代码不重复、逐行数量乘现价与市值相差不超过一分、逐行市值之和与总市值一致，才接受新的明细。空列表不视为清仓。缺少名称时显示证券代码，缺少可选金额时显示「—」。价格变动无法证明券商已同步最新成交。若电脑端没有数据，可在手机投资账本核对同步状态并使用「电脑查看」上传。

#### 独立命令行核对

[命令行入口](../../scripts/tzzb-preview.ts)单独构建临时插件，在本机浏览器授权，入口有效期 30 分钟。它不启动 KanBan，也不打开数据目录。终端与回调页只显示字段覆盖、行数、时间、核对和撤销结果，不显示持仓明细。

| 命令 | 同花顺连接名 | 生命周期 |
| --- | --- | --- |
| `pnpm tzzb:preview` | `KanBan TZZB Preview` | 使用随机端口，一次核对后申请撤销并退出 |
| `pnpm tzzb:preview --observe` | `KanBan TZZB Sync Check` | 需先腾出本机 3000 端口，授权后释放。终端输入 `check` 复查、`end` 结束并申请撤销，最长 24 小时 |

仅独立观察模式在内存保留令牌与首次、最近一次完整的对比样本。手动复查时先核对同一账户，在访问令牌到期时尝试刷新，后续只使用最新返回的刷新令牌。对比股数、成本、行情、盈亏、资金与同步时间。令牌到期时间用于判断本次刷新有无顺延，不能据此推断长期免登录。进程重启后会话无法恢复。

## 各来源的估值边界

| 来源 | 容易误算的情况 |
| --- | --- |
| [长桥](../../plugins/longbridge/src/longbridge-connections.ts) | 账户净资产、行情调整和逐日美元金额按不同时间口径处理。不要将现金和持仓再次加到总额上 |
| [Binance](../../plugins/binance/src/binance.ts) | Funding 的 `EQ_*` 仍属于原平台。仅在 Stocks 订单数量守恒时计算含买入费用的剩余加权成本。Spot 成交与当前报价不能替代成本，缺价保留数量 |
| [OKX](../../plugins/okx/src/okx.ts) | 平台总额与明细覆盖分别解释。Trading Bot 按币种汇总 `stgyEq`，不能推断逐策略明细 |
| [Bitget](../../plugins/bitget/src/bitget.ts) | 区分 Classic 和 UTA。UTA 现金范围检查拒绝含合约仓位或挂单的连接 |
| [BIT / Matrixport](../../plugins/bit/src/bit.ts) | Wallet 和 Balance+ 用独立 Prices 估值，不调用交易 RFQ。DCP 使用美元总头寸 `total_position`，订单只解释明细。明细失败仍可保留已取得的总头寸 |
| [Ethereum 与 BNB 观察钱包](../../plugins/evm/src/ethereum.ts) | 只读地址、代币与已知协议仓位。协议读取失败标记未知或部分覆盖，不按零处理 |

Lido 排队中的未领取申请用申请量，可领取时用检查点和 `getClaimableEther` 取得 ETH，已领取不再估值。Lista 即使 `slisBNB` 余额为零也检查申请，按 `uuid` 区分，用链上 BNB `amount` 估值，预计日期不表示已可领取。

### 长桥连接与行情

- 检测和登录发生在服务所在机器。支持仅 CLI、仅 SDK 或 CLI 优先且 SDK 备用。新连接默认 CLI。已登录 CLI 可直接预览，未登录可用一次性授权码。预检查和登录过程互斥，不自动安装或替换账户。SDK 使用独立 OAuth 与钥匙串，见[原生扩展](../deployment.md#长桥原生扩展)。
- 资产、逐日历史、指数、证券 K 线和日结走同一连接选择，读取前后校验真实账户。K 线、指数和收盘价按连接复用 CLI 服务，空闲 60 秒回收。每个通道独立限时 25 秒。取消不触发备用读取。两路失败保留安全诊断和上次快照。
- CLI 使用行情推送，SDK 每 15 秒轮询。双通道下 CLI 失败可转 SDK 并定期重试 CLI。行情连接只证明报价可用，资产已同步须以完整快照成功保存为准。
- 市场对比用历史指数日 K。服务端按上海日期和连接身份合并请求、顺序读取指数，不缓存失败或空结果。请求仍核对会话与来源，跨日、锁定或来源身份变化后不能沿用旧的客户端缓存。

### 长桥逐日资产

[逐日读取](../../src/server/asset-sources/longbridge-daily-assets.ts)只对显式启用的来源生效，绑定真实账户和首日。按已结束的上海自然日读取 `/v1/portfolio/profit-analysis-summary` 的美元 `ending_asset_value`。当前日沿用实时观测，不用 `invest_amount`、平台收益或今日汇率补历史本金。

网页和后台共用租约。每轮跨来源最多请求七日，失败也计数，总预算 45 秒。请求串行，失败来源至少等待五分钟。成功逐日保存，恢复后从缺失日继续。

[落库](../../src/server/persistence/sqlite-longbridge-daily-assets.ts)在事务内替换同日美股估值和来源历史，保留本金与其他账本。只校准已有组合观测中的长桥分量，缺少历史折算依据时保留缺失，不创建整套组合历史或正式日结。原始响应按账户和日期保存在实例数据目录的 `provider-history/longbridge/`。重试覆盖同日文件，不额外保留旧估值副本。

## 排查接入失败

先确认所选来源的官方包已构建或第三方版本已启用。再分别核对[本机网络和代理](../../scripts/local-network-environment.mjs)、公开接口、账户授权与产品范围。新进程会重新探测本机代理。公开接口可达不能证明账户读取成功。反馈时仅附脱敏错误、集成版本与操作步骤，涉及凭证或安全问题请[私下报告](../../.github/SECURITY.md)。
