# 脚本入口与职责

本目录保存持续维护的工程脚本及相应离线单测。命令定义以 [package.json](../package.json) 为准，环境与原生产物约束见 [工具链](../docs/operations/toolchain.md)。以下按职责索引现有文件，不改变脚本运行路径。

所有命令从仓库根目录执行。一次性调查脚本放已忽略的 `tmp/<topic>/`，不混入本目录；单测与对应模块放在一起。

## 开发与检查

| 命令 | 入口与作用 |
| --- | --- |
| `pnpm dev` | 先构建官方集成包，再由 [run-local-next.mjs](run-local-next.mjs) 校验工具链、准备本机网络环境并启动 Next.js；SDK 原生产物按需检查 |
| `pnpm start` | [run-local-next.mjs](run-local-next.mjs)：使用已有应用构建启动 Next.js；不会重新构建官方集成包 |
| `pnpm build` | 先由 `prebuild` 构建官方集成包，再执行 `next build`；SDK 原生产物按需显式构建 |
| `pnpm typecheck` | `tsc --noEmit`；首次检出或清除 Next.js 产物后，先按 [开发入口](../README.md#开发入口) 生成路由类型 |
| `pnpm test:unit` | [run-unit-tests.mjs](run-unit-tests.mjs)：发现 `scripts/` 和 `src/` 中既有 `*.test.ts` / `*.test.mjs`，通过 Node 执行离线单测 |
| `pnpm test` | 按顺序执行 `typecheck`、`design:lint`、`test:unit`；不启动应用构建或浏览器 |
| `pnpm ci:verify` | [ci-verify.mjs](ci-verify.mjs)：在隔离临时数据目录执行 frozen install、Next 路由类型生成、类型检查、设计检查、离线单测和生产构建，再校验这次构建的官方集成产物及握手，避免重复构建；供 GitHub-hosted Runner 使用 |
| `pnpm plugins:verify [--built]` | [verify-plugins.ts](verify-plugins.ts)：默认在临时目录构建官方集成后逐包握手；`--built` 校验已有 `dist/plugins/packages/`，须先完成本次构建；不读取正式数据、不发布独立插件产物 |

范围与新增测试约束见 [测试纪律](../AGENTS.md#测试纪律)。公开仓库由同一份 [CI workflow](../.github/workflows/ci.yml) 负责 PR 门禁与 main 构建。

## 应用发版

| 命令 | 入口与作用 |
| --- | --- |
| `pnpm release:check` | [release.mjs](release.mjs)：只读校验应用版本与最新编号章节一致、历史版本唯一且递减、日期及条目有效；允许首部保留独立的 Unreleased |
| `pnpm release:prepare <X.Y.Z>` | 同一脚本将 Unreleased 整理为带版本和上海日期的章节，同步应用版本并留下空的 Unreleased；写入失败时恢复原文件，恢复失败则保留原件并报错；不提交或发布 |
| `pnpm --silent release:notes [vX.Y.Z]` | 同一脚本只导出当前版本的完整章节，排除 Unreleased；未填写发布日期时拒绝导出；指定 Tag 时还要求版本匹配、Unreleased 为空，供打 Tag 前检查 |
| `node scripts/publish-release.mjs <vX.Y.Z> --check` | [publish-release.mjs](publish-release.mjs)：只读核对远端附注 Tag、main 提交、三项主分支检查和 Release 状态；Release workflow 去掉 `--check` 后创建并读回 Release |

版本选择、PR、Tag 与 Release 的操作顺序统一见 [版本发布](../docs/operations/github-actions.md#版本发布)。CI 在判定是否跳过应用构建前执行同一版本检查，纯文档 PR 也需通过。

## 原生扩展与本机授权

| 命令 | 入口与作用 |
| --- | --- |
| `pnpm native:longbridge:build` | [build-longbridge-keychain-sdk.mjs](build-longbridge-keychain-sdk.mjs)：编译并签署扩展，写入本机产物清单 |
| `pnpm native:longbridge:check` | [native-artifact.mjs](native-artifact.mjs)：校验源指纹、产物摘要和运行兼容性；也供构建脚本写清单 |
| `pnpm longbridge:keychain:repair` | [longbridge-keychain.mjs](longbridge-keychain.mjs)：显式交互修复 macOS 登录钥匙串，不由应用启动触发 |

首次使用 SDK 时检查原生产物，CLI 模式启动无需 SDK；原生源码、补丁与本机生成物的边界见 [原生产物](../docs/operations/toolchain.md#原生产物)。

## 设计工具

| 命令 | 入口与作用 |
| --- | --- |
| `pnpm design:lint` | [lint-design-tokens.mjs](lint-design-tokens.mjs)：递归检查 `src/app/` 的 CSS 与 UI 样式规则；存量记录在 [token-lint-baseline.json](design-system/token-lint-baseline.json) |
| `pnpm landing:build [--check]` | [build-landing-tabs.mjs](build-landing-tabs.mjs)：生成或校验介绍页离线使用的 UI SDK 控件脚本和许可证 |

验证范围和基线维护见 [设计契约](../DESIGN.md#变更与验证)，不能更新基线绕过检查。

## 数据与运维

### macOS 服务更新

| 命令 | 入口与作用 |
| --- | --- |
| `pnpm deploy:manual <commit-sha> [--check]` | [manual-deploy.mjs](manual-deploy.mjs)：通过 GitHub CLI 确认提交属于 `origin/main` 且最新主分支构建成功，再在临时 worktree 中调用 `runtime:update`；`--check` 不构建或切换服务 |

此入口要求目标 macOS 环境已安装后台服务；前置条件、操作顺序和回退边界见 [macOS 服务更新](../docs/operations/service-composition.md#更新已安装的-macos-服务)。

下列入口可能读取真实来源、写入业务数据或更改本机任务。命令索引仅说明现有能力，具体执行沿用本次授权与所属合同。

| 命令或脚本 | 入口与作用 |
| --- | --- |
| `pnpm runtime:prepare <新永久目录> [参数]` | [prepare-runtime.mjs](prepare-runtime.mjs)：准备独立的生产运行副本，不复制业务数据或安装任务；参数与迁移边界见 [后台自动采集](../docs/operations/service-composition.md#后台自动采集) |
| `pnpm runtime:update [--check]` | [update-runtime.mjs](update-runtime.mjs)：从临时部署 worktree 更新已安装的 macOS 服务，当前入口要求端口为 3001；沿用正式配置、数据与采集周期，验证失败恢复旧任务；`--check` 只检查配置，切换与备份边界见 [macOS 服务更新](../docs/operations/service-composition.md#更新已安装的-macos-服务) |
| `pnpm plugin:build [源码目录] [新输出目录]` | [build-source-plugin.mjs](build-source-plugin.mjs)：将指定官方集成的静态运行时依赖发射到应用构建目录，拒绝运行时依赖 `src/server/`；不安装或接触来源 |
| `pnpm plugin <list|available>` | [source-plugin.ts](source-plugin.ts)：只读列出当前构建包含的官方集成；不支持安装、导入、更新、停用、卸载或第三方插件 |
| `pnpm plugins:build [新输出目录]` | [build-source-plugins.mjs](build-source-plugins.mjs)：构建随应用提供的全部官方集成包，默认输出 `dist/plugins/packages/`；不接触来源数据 |
| `pnpm build` | 先构建官方集成包，再构建 Next 应用；正式运行时只从应用构建目录加载这些包 |

| `pnpm background:run` | [run-background.mjs](run-background.mjs) / [run-background-collection.ts](run-background-collection.ts)：一次后台检查，执行到期全量、失败补试及正式日结；必须显式指定正式数据目录 |
| `pnpm background:launchd <install\|status\|remove\|print>` | [background-launchd.mjs](background-launchd.mjs)：管理永久副本的网页常驻与每分钟后台检查任务；移除不删除数据 |
| `pnpm daily-settlement:run` | [run-formal-daily-settlement.ts](run-formal-daily-settlement.ts)：独立运行生产日结服务；`APP_ENV=test` 不会将此 CLI 切换为测试替身，合同见 [正式日结](../docs/operations/service-composition.md#正式日结) |
| `pnpm daily-settlement:launchd <install\|status\|remove\|print>` | [formal-daily-settlement-launchd.mjs](formal-daily-settlement-launchd.mjs)：安装、查询、移除或打印本实例的 macOS 任务配置 |
| `pnpm migrate:json-to-sqlite <dashboard.sqlite> <dashboard.json> <cards.json>` | [migrate-json-to-sqlite.ts](migrate-json-to-sqlite.ts)：显式迁移旧 JSON；目标空库校验及备份见 [服务生命周期](../docs/operations/service-composition.md) |
| [import-source-investment-history.ts](import-source-investment-history.ts) | 独立来源历史导入工具，参数为数据库路径、记录 JSON 和可选的 `--apply`；默认只读分析，`--apply` 先备份再导入。历史原件与三本账归属见 [ADR-0007](../docs/adr/0007-unify-investment-books.md) |

历史导入入口需启用与其他 TypeScript CLI 相同的别名加载器：

```sh
node --experimental-transform-types --import ./scripts/register-ts-alias.mjs ./scripts/import-source-investment-history.ts <数据库> <记录JSON> [--apply]
```

## 辅助模块与专项检查

| 文件 | 职责 |
| --- | --- |
| [check-toolchain.mjs](check-toolchain.mjs) | 安装、启动与 CLI 共用的 Node/pnpm 版本检查 |
| [ci-scope.mjs](ci-scope.mjs) | PR/main 共用的变更范围判定，输出应用检查与原生检查需求；无法确认基线时完整检查 |
| [local-network-environment.mjs](local-network-environment.mjs) | 为本机启动准备 Node 网络环境，处理不可达的本地代理 |
| [register-ts-alias.mjs](register-ts-alias.mjs) / [ts-alias-loader.mjs](ts-alias-loader.mjs) | TypeScript CLI 与单测的 `@/` 别名加载支持 |
| [check-https-auth.mjs](check-https-auth.mjs) | 独立的 HTTPS 认证浏览器检查，使用隔离构建、临时 TLS 与虚拟 Passkey；运行前提与证据边界见 [认证传输](../docs/operations/auth-transport.md#验证入口) |

专项脚本按需运行，存在不代表最近已通过。
