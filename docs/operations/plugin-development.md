# 账户与插件开发

第三方代码会在运行 KanBan 的电脑上执行，可接触授予它的凭证。独立进程不提供安全沙箱。社区收录只表示目录登记，不保证代码经过审核或签名。检查未知实现时使用隔离数据目录和专用只读凭证。

## 添加账户

1. 从「资产 → 添加账户」选择平台、EVM 观察钱包或手工账户。需要第三方平台时，先在[插件市场](../ui.md#插件市场)安装并启用对应插件。提供行情的 CoinGecko 无需添加账户。
2. 平台账户只授权读取，长桥见[连接方式](#长桥连接与行情)。钱包只填公开地址并选择链。手工账户填写名称，在确认页选择资产类别，录入首笔余额后计入总览。
3. 核对账户、读取范围与[收益归属](../../CONTEXT.md#手工余额与账本归属)。要添加同平台的另一个账户，再选一次该平台并使用另一账户的授权。同一身份只更新授权，保留原记录。钱包按链和地址集合识别。
4. 在「资产 → 全部账户」点账户名称，再点「账户设置」即可更名、重新授权或断开连接。断开保留历史，[永久删除](../../CONTEXT.md#接入与生命周期)只清除本机数据。

### 行情和钱包节点

打开「设置 → 插件市场」，选中对应的官方集成，点「设置」或「更换」。各项独立验证和保存，已有配置无需重填。

| 官方集成 | 按需填写 | 使用范围 |
| --- | --- | --- |
| CoinGecko | Demo API 密钥 | 参考行情和两个观察钱包共用一份，无需接入钱包 |
| Ethereum 观察钱包 | Ethereum RPC 地址 | 仅用于 Ethereum |
| BNB Smart Chain 观察钱包 | BNB Smart Chain RPC 地址 | 仅用于 BNB Smart Chain |

节点使用 HTTPS，本机调试可用 `http://localhost`。保存时检查链 ID。读取代币还需要节点支持 `alchemy_getTokenBalances` 和 `alchemy_getTokenMetadata`。

接入钱包时只勾选要读取的链，缺节点可在当前步骤直接补填。没有行情密钥也能读取数量，缺价时按[估值规则](../../CONTEXT.md#金额与估值)展示。补配行情后刷新资产取得新报价。

## 来源分类与安装入口

在「设置 → 插件市场」选中插件，展开「插件信息」查看来源和版本。

| 类别 | 从哪里来 | 如何使用 |
| --- | --- | --- |
| 官方集成 | 随应用构建到 `dist/plugins/packages/` | 随应用更新，不能从第三方包覆盖 |
| 社区收录 | [社区目录](../../plugins/registry.json)登记的第三方仓库 | 核对发布者、权限和版本，确认后安装 |
| 外部插件 | 公开的 [GitHub Release](../../src/server/asset-source-plugins/github-source.ts) 或本机 `.tar.gz` 包 | 点「安装插件」，选择「从 GitHub 安装」或「导入本地插件包」，预览后确认 |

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

[插件管理器](../../src/server/asset-source-plugins/manager.ts)通过[宿主](../../src/server/asset-source-plugins/stdio-host.ts)逐行交换 JSON-RPC 2.0 消息。先 `initialize` 核对清单，再按声明调用 `authorization.preview`、`authorization.revalidate`、`assets.read` 或 `extension.call`。stdout 只写协议消息，调试信息走 stderr，均不得包含凭证或账户正文。

- [账户类型目录](../../src/app/api/asset-sources/plugins/route.ts)要求所有者登录，按可用性返回表单描述。[接入流程](../../src/server/asset-source-onboarding.ts)临时加密预览材料，对前端隐藏凭证正文和持仓明细。确认时重验账户、权限、范围与初始归属，已有账户重新授权保留原身份。手工账户另按[类别与纳入范围](../../CONTEXT.md#手工余额与账本归属)处理。
- 普通操作用独立进程，默认预算 60 秒，响应缓冲上限 8 MiB，每个普通请求最多反向调用 16 次。超时或取消清理子进程。长桥复用进程保留 OAuth 状态和行情流，空闲 11 分钟回收，取消订阅不结束其他请求。
- 凭证通过 stdin 传递，禁止写入命令行或日志。只传允许的语言、时区及代理变量。仅长桥额外获得 `PATH`、`HOME` 和[本机配置](../deployment.md#本机配置)中的长桥 CLI、OAuth 变量。应用加密密钥、数据库连接和 Node 预加载选项不得交给集成。
- 反向调用仅开放 `prices.quote`（USDT、BTC）、资产读取期间的 `credentials.persist` 和清单声明的 `configuration.read`（`coingecko.apiKey`、`rpc.ethereum`、`rpc.bsc`）。长桥额外能力只针对已绑定的长桥账户，核心复核账户与连接状态。

## 各平台的估值边界

| 平台 | 容易误算的情况 |
| --- | --- |
| [长桥](../../plugins/longbridge/src/longbridge-connections.ts) | 账户净资产、行情调整和逐日美元金额按不同时间口径处理。不要将现金和持仓再次加到总额上 |
| [Binance](../../plugins/binance/src/binance.ts) | Funding 的 `EQ_*` 仍属于原平台。仅在 Stocks 订单数量守恒时计算含买入费用的剩余加权成本。Spot 成交与当前报价不能替代成本，缺价保留数量 |
| [OKX](../../plugins/okx/src/okx.ts) | 平台总额与明细覆盖分别解释。Trading Bot 按币种汇总 `stgyEq`，不能推断逐策略明细 |
| [Bitget](../../plugins/bitget/src/bitget.ts) | Classic 总览的 `earn` 已含普通理财，不叠加理财宝汇总。账户明细未列出 Cash+ 时，按最新凭证流水的 `balance` 补入，空流水查单币余额。凭证按 1:1 USDT 估算。UTA 优先用账户内 Cash+ 的美元估值，缺少时查现金宝持仓，拒绝含合约仓位或挂单的连接 |
| [BIT / Matrixport](../../plugins/bit/src/bit.ts) | Wallet 和 Balance+ 用独立 Prices 估值，不调用交易 RFQ。DCP 使用美元总头寸 `total_position`，订单只解释明细。明细失败仍可保留已取得的总头寸 |
| [Ethereum 与 BNB 观察钱包](../../plugins/evm/src/ethereum.ts) | 只读公开地址。发现与询价分离，普通资产只为[关注范围](../../CONTEXT.md)内的余额询价。专用协议头寸独立读取，读取失败保留未知或部分覆盖 |

Lido 排队中的未领取申请用申请量，可领取时用检查点和 `getClaimableEther` 取得 ETH，已领取不再估值。Lista 即使 `slisBNB` 余额为零也检查申请，按 `uuid` 区分，用链上 BNB `amount` 估值，预计日期不表示已可领取。

### 长桥连接与行情

- 检测和登录发生在服务所在机器。支持仅 CLI、仅 SDK 或 CLI 优先且 SDK 备用。新连接默认 CLI。已登录 CLI 可直接预览，未登录可用一次性授权码。预检查和登录过程互斥，不自动安装或替换账户。SDK 使用独立 OAuth 与钥匙串，见[原生扩展](../deployment.md#长桥原生扩展)。
- 资产、逐日历史、指数、证券 K 线和日结走同一连接选择，读取前后校验真实账户。K 线、指数和收盘价按连接复用 CLI 服务，空闲 60 秒回收。每个通道独立限时 25 秒。取消不触发备用读取。两路失败保留安全诊断和上次快照。
- CLI 使用行情推送，SDK 每 15 秒轮询。双通道下 CLI 失败可转 SDK 并定期重试 CLI。行情连接只证明报价可用，资产已同步须以完整快照成功保存为准。
- 市场对比用历史指数日 K。服务端按上海日期和连接身份合并请求、顺序读取指数，不缓存失败或空结果。请求仍核对会话与账户，跨日、锁定或账户身份变化后不能沿用旧的客户端缓存。

### 长桥逐日资产

[逐日读取](../../src/server/asset-sources/longbridge-daily-assets.ts)只对显式启用的账户生效，绑定真实账户和首日。按已结束的上海自然日读取 `/v1/portfolio/profit-analysis-summary` 的美元 `ending_asset_value`。当前日沿用实时观测，不用 `invest_amount`、平台收益或今日汇率补历史本金。

网页和后台共用租约。每轮跨账户最多请求七日，失败也计数，总预算 45 秒。请求串行，失败账户至少等待五分钟。成功逐日保存，恢复后从缺失日继续。

[落库](../../src/server/persistence/sqlite-longbridge-daily-assets.ts)在事务内替换同日美股估值和账户历史，保留本金与其他账本。只校准已有组合观测中的长桥分量，缺少历史折算依据时保留缺失，不创建整套组合历史或正式日结。原始响应按账户和日期保存在实例数据目录的 `provider-history/longbridge/`。重试覆盖同日文件，不额外保留旧估值副本。

## 排查接入失败

先确认所选平台的官方包已构建或第三方版本已启用。再分别核对[本机网络和代理](../../scripts/local-network-environment.mjs)、公开接口、账户授权与产品范围。新进程会重新探测本机代理。公开接口可达不能证明账户读取成功。反馈时仅附脱敏错误、集成版本与操作步骤，涉及凭证或安全问题请[私下报告](../../.github/SECURITY.md)。
