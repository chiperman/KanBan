# 运行与维护

日常开发见 [README](../README.md#本地运行)。长期开机运行时，使用独立的 macOS 运行副本和正式数据目录。发布 [GitHub Release](../.github/CONTRIBUTING.md#应用发版) 或更新介绍页不会切换本机服务。

## 本机配置

| 配置 | 用途与边界 |
| --- | --- |
| `.env.local` | 本机服务配置。不得提交、贴入问题报告或写入前端 |
| `PAD_SECRET_ENCRYPTION_KEY` | 服务端使用的 32 字节密钥的 Base64 表示，用于[凭证存储](../src/server/credentials/secret-store.ts)和[备用登录](../src/server/auth/recovery.ts)。已有数据必须沿用原密钥 |
| `KANBAN_DATA_DIR` | [生产服务](../src/server/production.ts)默认使用工作目录的 `data/`。后台任务使用独立的绝对路径，包含数据库、凭据、所有者认证和本机配置 |
| `PORT` / `PAD_PUBLIC_ORIGIN` | 开发默认 3000，永久副本默认 3001。外部访问用实际 HTTPS 入口，网页和后台保持一致 |
| `LONGBRIDGE_SERVE_BIN` | 长桥 CLI 不在后台任务的 PATH 时，指定可执行文件的绝对路径 |
| `LONGBRIDGE_OAUTH_CLIENT_ID` | 使用[长桥 SDK 授权](../plugins/longbridge/src/longbridge-keychain-sdk.ts)时必填的 OAuth 客户端 ID |
| `LONGBRIDGE_OAUTH_CALLBACK_PORT` | 长桥 SDK 的 OAuth 回调端口，默认 60355。自定义时须为 1 至 65535 的整数 |

`.next/`、`dist/plugins/` 和 `*.tsbuildinfo` 是构建产物，停止相关进程后可重新生成。`next-env.d.ts` 由 Next.js 管理。不要把 `data/`、数据库旁的 WAL/SHM、凭证、运行锁或已签署的原生扩展当作普通缓存删除。

## 模型服务

在桌面端「设置 → AI 助手」填写兼容 OpenAI Chat Completions 的接口基址，模型须支持流式输出和工具调用。只填主机和端口时使用 `/v1`，自定义路径按填写值使用。获取列表请求 `GET /models`，发送问题后才请求 `POST /chat/completions`。未提供列表时可直接填写模型 ID。

- 每个服务分别填写名称、实际地址、可选 API Key 和默认模型。Magpie 与本地推理服务都按各自显示的地址填写。回环地址指向 KanBan 服务端所在电脑。免密连接不发送 Authorization 请求头。
- 首个服务自动成为新对话默认服务，之后可以改选。移除默认服务后，按添加顺序选用剩余服务中的第一个作为新对话默认。已有会话不会自动改用其他服务。聊天中打开模型菜单只获取各服务的模型列表，单个服务不可用时可以选其他服务，也可以使用已保存的模型 ID。
- 远端使用 HTTPS。回环和明确指定的内网 IP 可使用 HTTP，明文会暴露请求内容，仅限可信连接。接口不跟随重定向。地址中不要放凭证、查询参数或片段。
- 保存 API Key 依赖本机服务端加密密钥，更换地址时不转发原密钥。网关可能向外部模型转发对话并计费。数据范围见[身份与隐私](../CONTEXT.md#身份与隐私)。
- 查询公开证券行情、新闻和财报需要已启用的长桥插件和已登录的长桥 CLI。BTC 与 USDT 使用 CoinGecko 插件。未连接时不补造价格。查询行情不会触发账户授权。
- 报告与提醒默认关闭。启用后，已登录桌面工作台可见时约每 5 分钟检查，也会在既有后台采集完成后检查。不会安装新定时任务。按上海日期生成上一自然日和上一完整周的报告，停机期间不会实时监控。最新 100 条保存在本机。
- 问答、长期偏好、提醒、历史持仓明细和查询回执以明文保存在本机受权限保护的 SQLite 中。管理或复制整个数据目录时按真实资产数据保护。

## 认证与访问

- 本机 HTTP 限 `localhost`、`127.0.0.1` 和 `[::1]`。页面会把回环 IP [重定向到 localhost](../src/server/auth/canonical-origin.ts)。远程入口设置 `PAD_PUBLIC_ORIGIN=https://主机名[:端口]`，不用路径、末尾斜线或用户信息。反向代理应阻止外部直连后端 HTTP。`pnpm dev:tailnet` 沿用这份配置。
- WebAuthn 使用配置入口的 origin 与主机名作为 RP ID 的依据，凭证不能跨 RP ID 复用。[来源检查](../src/server/auth/request-origin.ts)拒绝不匹配的 `Origin` 和跨站写请求。配置公开入口后，仍可识别监听端口上的本机 HTTP 来源。缺少浏览器来源头不免除认证。
- [登录与挑战 Cookie](../src/server/auth/cookies.ts)的名称带监听端口。二者均为 HttpOnly，HTTPS 下设置和清除均带 Secure。登录会话用 SameSite=Lax，挑战用 Strict，五分钟有效且只能消费一次。
- [会话](../src/server/auth/session.ts)驻留单个进程，浏览器会话结束、[空闲超时](../src/shared/session-policy.ts)或服务重启后需重新验证。同一入口不支持多个独立认证实例。网页登录和来源授权各自独立。
- 需要隔离验收时，在已构建的隔离副本运行 [`node scripts/check-https-auth.mjs`](../scripts/check-https-auth.mjs)。它用临时 TLS 代理和虚拟认证器，不在 `pnpm test` 内，也不覆盖真实证书或代理配置。

## 长桥原生扩展

仅用 CLI 无需构建 SDK。选用 SDK 或 SDK 备用时，在实际运行副本中准备[原生扩展](../plugins/longbridge/native/)。本机验证环境为 macOS arm64，原生 CI 使用 Rust 1.99.0。

| 命令 | 作用 |
| --- | --- |
| [`pnpm native:longbridge:build`](../scripts/build-longbridge-keychain-sdk.mjs) | 使用锁定的 Cargo 依赖编译并签署扩展。Rust 源码、锁文件或 OAuth 补丁变更后重新构建 |
| [`pnpm native:longbridge:check`](../scripts/native-artifact.mjs) | 核对源指纹、产物摘要和运行兼容性。已有兼容签署产物时运行不依赖 Cargo |
| [`pnpm longbridge:keychain:repair`](../scripts/longbridge-keychain.mjs) | 显式交互修复登录钥匙串。启动时不自动修复或降级到明文 |

保留两份 Cargo 锁文件和[本地 OAuth 补丁](../plugins/longbridge/native/vendor/longbridge-oauth/)。`target/`、本机二进制和 `artifact.json` 不入库。新运行副本须单独核对产物。CLI 与 SDK 的账户绑定和读取策略见[长桥连接与行情](operations/plugin-development.md#长桥连接与行情)。

## 永久运行副本

**首次沿用现有数据前**，停止旧服务并完整备份原数据目录。复制数据库、凭据、所有者认证和外部配置，保留原服务端密钥。开发和正式实例分别使用独立的数据库，禁止同时向同一库采集。

在源码仓库运行下面的准备命令。将示例环境文件路径换成目标实例的实际路径。新目录必须在源码之外且尚不存在，数据目录也须位于源码和运行副本之外。

```sh
pnpm runtime:prepare "$HOME/Library/Application Support/KanBan/runtime-v1" \
  --data-dir "$HOME/Library/Application Support/KanBan/data" \
  --env-file /绝对路径/.env.local --port 3001
cd "$HOME/Library/Application Support/KanBan/runtime-v1"
pnpm background:launchd print
```

[准备脚本](../scripts/prepare-runtime.mjs)复制当前工作树，**包含未提交改动和未忽略的新文件**。它单独复制指定的环境文件，写入 `.kanban-runtime.json`，独立安装依赖并用临时空库构建。它不迁移数据、不安装任务。远程访问时准备命令另传 `--origin`，与反向代理配置一致。运行副本禁止启动开发服务器。

核对 `print` 输出中的 Node、目录、入口和端口。需要 SDK 时先准备原生扩展。确认要启用当前用户的网页和采集任务后，在该副本中执行以下命令。

```sh
pnpm background:launchd install
pnpm background:launchd status
```

[任务管理器](../scripts/background-launchd.mjs)固定 Node、PATH、登录入口和数据目录，日志写在正式数据目录。本机默认入口为 [localhost:3001](http://localhost:3001/)。`pnpm background:launchd remove` 移除任务，保留数据。

## 更新已安装的 macOS 服务

要求两个任务属于同一运行副本、端口为 3001，且 GitHub CLI 已登录。在**源码仓库**把下方占位文字换成已合入 `main` 的目标提交 SHA，先核对主分支构建。

```sh
sha='目标提交 SHA'
pnpm deploy:manual "$sha" --check
```

[部署入口](../scripts/manual-deploy.mjs)即使带 `--check` 也会获取 `origin/main` 并核对该 SHA 最新的主分支推送构建。PR 或手动运行结果不替代它。检查模式不构建、不切换任务。

检查通过且确认要更新服务后，在同一个终端执行 `pnpm deploy:manual "$sha"`。它在临时 worktree 中调用 [`pnpm runtime:update`](../scripts/update-runtime.mjs)，沿用已安装服务的数据目录、环境文件与入口。底层命令的 `--check` 只检查本机安装配置，不能替代上述主分支检查。

1. 在新目录安装、构建，旧版继续服务。准备失败保留旧版。
2. 暂停新采集，等当前批次退出。通过 SQLite 在线备份保存数据库和原任务到新版的 `.runtime-rollback/`，再切换网页和后台任务。
3. 检查静态文件、首页和后台心跳。失败时尝试恢复原任务。**自动回退不撤销数据库写入**，结构不兼容时需独立迁移与恢复方案。
4. 成功后保留当前和上一副本，仅清理同数据目录且符合命名及路径校验的更早副本。若中断后遗留更新锁，先核对锁目录 `owner.json` 中的进程和任务状态。

## 后台自动采集

[后台服务](../src/server/background-collection.ts)在 Mac 用户登录后每分钟检查。网页关闭或登录超时不停止后台。休眠或关机时不运行，恢复后检查到期任务，不补造漏采日期。

| 任务 | 调度与失败处理 |
| --- | --- |
| 来源全量读取 | 从批次开始计时，每小时一轮。失败来源在本轮第 5、15 分钟补试，跳过已恢复或断开的来源。补试与单来源手动刷新不重置周期 |
| 长桥 SDK 授权 | 启用 SDK 的连接每 24 小时检查本地到期时间，距到期不超过 24 小时才联网续期。暂时失败按第 5、15 分钟补试，明确拒绝或越权则等待重新授权 |
| 长桥逐日资产 | 只处理显式启用的来源。后台每轮检查触发一次，网页根据实际刷新结果触发。共用租约和[补取限制](operations/plugin-development.md#长桥逐日资产) |
| 正式日结 | 每 15 分钟检查一次，仍须符合独立的市场窗口。启用综合后台后不要同时运行独立日结任务 |

网页和后台[共用刷新周期](architecture.md#刷新与并发)。补试计划在读取前持久化。设置中的任务加载状态、近期心跳、批次报告和今日覆盖分别核对。查询状态不触发采集。`pnpm background:run` 会执行一次**真实**后台检查，必须设置绝对路径 `KANBAN_DATA_DIR`，拒绝 `APP_ENV=test`。

### 正式日结

[执行器](../src/server/settlement/formal-daily-settlement.ts)按持仓市场交易日历和已确认的常规盘收盘价确定锚点，处理休市、半日市和夏令时。无证券时用上海自然日加密资产截点。按来源单独保留市场、身份和时间证据，重启后继续判定。采集结束再次核验窗口，漏采不补造。[唯一键](../src/server/persistence/sqlite-formal-settlements.ts)防止重复覆盖，不改写实时快照、基准和趋势。

独立的 [`pnpm daily-settlement:run`](../scripts/run-formal-daily-settlement.ts)始终使用生产装配，`APP_ENV=test` 不会隔离它。[`pnpm daily-settlement:launchd`](../scripts/formal-daily-settlement-launchd.mjs)支持 `print`、`install`、`status`、`remove`。执行前核对实例和数据目录。

## 备份与恢复

- 完整迁机需要数据目录和原服务端密钥。[业务备份](../src/server/backup/business-data-backup.ts)不含本机凭证，不能替代完整迁机备份。恢复后自动来源需要重新授权。外部服务配置、助手设置、历史会话和长桥归档不随业务备份替换。
- 导出和恢复预演在只读事务中获取快照，不触发账本迁移。正式恢复校验预演返回的 `checksum`。旧格式缺少现有历史时，先核对受影响条数，再提交 `discardConfirmation`。取得写事务后再次检查，文件或将丢弃的历史变化时须重新预演。
- 旧备份缺少趋势时使用备份内的日初快照，其他缺失集合按空集合恢复。替换时撤销旧任务的写入资格，清除旧刷新周期、采集报告及补试计划。心跳和租约不属于业务备份。凭证清理见[写入与恢复](architecture.md#写入与恢复)。

### 旧数据与历史导入

旧 JSON 不在启动时自动导入。[`pnpm migrate:json-to-sqlite <dashboard.sqlite> <dashboard.json> <cards.json>`](../scripts/migrate-json-to-sqlite.ts)要求目标库为空，并备份原文件。

日常历史导入使用收益页的「管理记录」。单独使用[来源历史导入脚本](../scripts/import-source-investment-history.ts)时，以下命令默认只读分析，确认后追加 `--apply` 才会备份并导入。结果中可能含账户信息，不要公开转发。

```sh
node --experimental-transform-types --import ./scripts/register-ts-alias.mjs \
  ./scripts/import-source-investment-history.ts /绝对路径/dashboard.sqlite /绝对路径/记录.json
```
