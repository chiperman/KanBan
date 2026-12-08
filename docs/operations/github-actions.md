# GitHub Actions CI/CD

公开仓库只使用 GitHub-hosted Runner，不接入自托管 Runner。CI、版本发布与服务部署分别执行；PR、分支推送和 `main` 合并不更新已部署的应用实例。

## 日常开发

```sh
git switch -c feat/<topic>
pnpm install --frozen-lockfile
pnpm dev
```

代码提交前按影响范围验证，通常先在本地运行：

```sh
pnpm test
```

仅改文档时检查事实与引用，不要求本地运行应用测试。

涉及生产构建、Next 配置或运行时入口时，再运行：

```sh
pnpm build
```

推送分支并创建 PR：

```sh
git push -u origin feat/<topic>
```

PR 和 main 共用 [CI workflow](../../.github/workflows/ci.yml)。PR 在干净的 Ubuntu Runner 中执行安装、路由类型生成、类型检查、设计检查、离线单测和生产构建。构建生成全部官方集成，随后对这批产物执行初始化握手；不再为握手重复构建一遍。

纯文档或 `landing/` 内容的 PR 会跳过应用安装、测试和构建，但保留成功的必过检查，避免分支保护一直等待。其他改动默认完整检查。影响范围由 [ci-scope.mjs](../../scripts/ci-scope.mjs) 统一判定；事件、比较基线或 Git diff 无法确认时，执行完整检查，不猜测跳过。手动运行也执行完整检查。

PR、main push 和手动触发的 `CI` workflow 都先执行 `node scripts/release.mjs`，检查应用版本与更新日志一致；纯文档或介绍页改动也不跳过这项检查。它不安装依赖，也不执行发版操作。

同一 PR 有新提交时，取消旧的 CI、CodeQL、Dependency review 和 Native SDK 运行；不同 PR 互不取消。PR 检查失败时不能合并。CodeQL 保留所有 PR 扫描及每周扫描，以满足安全告警门禁和持续检查。

修改官方集成、共享 SDK 或构建逻辑时，本地可先运行 `pnpm plugins:verify`。它不读取正式数据、不调用真实账户 API，也不发布插件产物；它只验证官方源码构建结果和协议边界。

## 合并与部署

单人维护阶段，PR 不强制独立审批；外部贡献仍由维护者审阅后决定是否合并。管理员同样受分支保护约束：应用验证（`Typecheck, design lint, unit tests and build`）、Dependency review、CodeQL 扫描和 Rust native checks 必须通过，讨论须解决，分支须保持最新。Dependency review 拒绝新引入的高危及严重依赖；CodeQL 另有高危及以上安全发现的合并门禁，扫描任务成功不代表没有告警。

`Native SDK` 先在 Ubuntu 判定影响范围；原生源码、锁文件、构建/产物校验脚本、相关工具链或原生工作流变化时，才在 GitHub-hosted macOS 安装固定 Rust 并编译、运行现有契约测试。其他改动在 Ubuntu 完成同名检查，不启动 macOS；判定任务失败则必过检查也失败。它不连接部署环境的 Keychain 或真实账户。JavaScript/TypeScript 的离线检查继续在 Ubuntu 执行。

默认 Squash merge，需要保留多个独立提交时才使用 Rebase merge；禁止 Merge Commit、强推或删除 `main`。CI 失败先修复，不通过管理员绕过门禁。

合并到 `main` 后，同一份 `CI` 对每次 push 的最新提交完整验证并构建，成功后保存提交元数据；一次 push 包含多个提交时，不为中间提交各启动一轮。PR 与 main 使用同一个验证任务和工具链，保留现有必过检查名称；手动运行执行完整检查，但不能代替 main push 的构建记录。`Deploy landing page` 只在 `landing/` 或其 workflow 改动时发布，也可手动运行。这些工作流不连接已部署实例，不读取其数据或凭证。

main 的应用构建、CodeQL 和 Native SDK 验证不共用可互相替换的并发组；新 push 不会取消已经运行或等待的旧 push 验证，资源不足时由 GitHub 调度。验证结束可能成功或失败，不保证完成顺序。Pages 负责发布最新介绍页，同一发布组保留最新任务，不承担应用验证。

CI 验证失败时上传 `.ci-run/verification.json`，记录步骤、退出状态和耗时；详细输出仍见 Actions 日志，附件不包含环境变量、临时数据库或凭证。

Dependabot 漏洞告警和安全修复 PR 在 GitHub 仓库设置中启用。[Dependabot 配置](../../.github/dependabot.yml) 将 GitHub Actions 的常规更新按月分组，并将 npm 与两份 Cargo 项目的常规更新 PR 上限设为 0。Node 类型的大版本随工具链显式升级。

## 官方集成和 Pages

- `.github/workflows/pages.yml`：`main` 的介绍页或其 workflow 更新后发布 `landing/` 到 GitHub Pages。
- `plugins/` 中的官方集成由 `pnpm build` 编译到 `dist/plugins/packages/`，并随应用构建一起验证。

官方集成随 KanBan 应用升级，不单独发布插件 Release。增加官方平台需要提交源码 PR，经 CI 和维护者审核后随应用发布。第三方插件的安装和运行规则见[集成开发说明](plugin-development.md#来源分类与安装入口)。

## 版本发布

应用版本以 [package.json](../../package.json) 为准，使用 `X.Y.Z`；应用 Tag 和 GitHub Release 使用 `vX.Y.Z`。[CHANGELOG.md](../../CHANGELOG.md) 是发布说明的唯一来源，Release 正文复用对应章节，不另外维护一份。

日常完成功能或修复时，将面向用户的变化记入 `## [Unreleased]`，随功能 PR 一起审阅；该章节不带日期、不绑定版本号，可以为空。已发布章节保持不变，不按开发日期分段，也不直接复制提交标题作为用户说明。

完成一组可交付功能，或修复影响日常使用、安全与数据正确性的问题时，评估发布新版本；只有文档、内部重构或构建次数变化时，通常无需单独发版。日常提交、合并和重复构建不自动升级版本。

应用发布包括整理版本和 Changelog、提交发布 PR、等待合并后主分支检查通过、为固定提交打 Tag，再由 Actions 创建 GitHub Release。部署者按需要更新运行实例，使用已确认版本的固定 SHA，部署本身不升级版本号。

### 准备版本

从上一个应用 `vX.Y.Z` 发布基线核对本批全部变化，补齐 Unreleased 中遗漏的实际交付内容，按新增、改进、修复及兼容性变化归纳，空分类不保留。以最高兼容影响决定版本，不按提交数量或单个提交前缀推断，也不借用历史 `plugins-*` Tag。

- 兼容修复升 patch，新增功能升 minor。
- 当前 `0.x` 阶段，不兼容的接口、配置或数据格式变化也升 minor，并单列迁移与恢复要求；进入 `1.0.0` 后，不兼容变化升 major。
- 同一批次只升一次。确定版本后执行下列命令；`0.2.1` 仅为示例，实际版本按本批变化选择。

```sh
pnpm release:prepare 0.2.1
pnpm release:check
```

`release:prepare` 将 Unreleased 整理为 `## [X.Y.Z] - YYYY-MM-DD`，按上海时区填写当天日期，同步 `package.json`，并保留一个空的 Unreleased。它拒绝空记录、相同版本和降版；先暂存两个文件的内容再替换，替换失败时恢复已改文件，恢复失败则保留原件目录并报错。命令不提交代码、不创建 Tag 或 Release。为兼容既有准备记录，检查仍接受最新版本的“未发布”标记，正式导出前须填写实际发布日期。

检查 diff 和发布说明，再把版本号、完整 Changelog 和最终日期通过同一发布 PR 合入 `main`。延期导致日期变化时，更新日期并重新通过 CI。回补没有正式发布日期的旧版本仍使用“历史开发版本”，依据 Git 写明源码边界，不补造版本或日期；此标记不能用于当前版本。

### Tag 触发发布

合并后，固定发布 PR 合入后的 SHA，等待该 SHA 的 main push `CI`、`CodeQL` 和 `Native SDK` 全部成功。在干净的工作副本同步 main 并核对当前 HEAD；如果 main 已进入下一批开发，应使用检出上述固定 SHA 的独立工作副本：

```sh
git pull --ff-only
pnpm release:check
pnpm --silent release:notes
```

核对当前版本和输出说明后，创建附注 Tag，只推送这个 Tag：

```sh
release_version=$(node -p 'JSON.parse(require("node:fs").readFileSync("package.json", "utf8")).version') &&
release_tag="v$release_version" &&
release_sha=$(git rev-parse HEAD) &&
pnpm --silent release:notes "$release_tag" &&
git tag -a "$release_tag" "$release_sha" -m "KanBan $release_tag" &&
git push origin "refs/tags/$release_tag"
```

指定 Tag 导出说明会同时校验版本、发布日期和 Unreleased 为空，任一步失败都停止，不能继续创建或推送 Tag。

[Release workflow](../../.github/workflows/release.yml) 在 GitHub-hosted Ubuntu Runner 中使用仓库提供的 `GITHUB_TOKEN`，无需新增 AI 服务或密钥。它执行以下步骤：

1. 检出 Tag 对应源码，要求远端为附注 Tag，且与当前提交、应用版本和 Changelog 一致；Unreleased 不得残留待发布条目。
2. 确认该 SHA 已合入 main，且该 SHA 最新的 main push `CI`、`CodeQL`、`Native SDK` 全部成功。PR、手动检查或旧的成功运行不能替代正在重跑或失败的最新检查。
3. 从 Changelog 提取当前版本完整章节，创建正式 GitHub Release 并标为最新。应用提供 GitHub 自动源码归档，不另行上传本机数据或构建产物。
4. 读回 Release，核对 Tag、标题、正文和正式发布状态，再次核对远端 Tag 的提交。

每次单独推送一个应用 Tag，不批量推送。工作流同一时刻只运行一个应用发布任务；任务因并发排队被取消时，核对现有 Release 后重新运行。已发布 Tag 不移动、不覆盖。若已有更高正式应用版本，拒绝补发旧版本；忽略历史 `plugins-*` 版本。重复执行遇到内容一致的正式 Release 时只核对，不重复创建；同名内容或状态不同则停止，不自动覆盖。

如果 Tag 已推送但主分支检查尚未结束或出现临时 API 错误，先查看 Actions 日志和现有 Release 状态，等待或修复外部原因后重新运行该 Tag 的 Release workflow。Tag 源码自身的版本或内容校验失败时，重跑不会修复；保留该 Tag，修正后准备新版本。不要删除或重打 Tag。可在干净且检出同一 Tag 源码的工作副本执行只读预检：

```sh
node scripts/publish-release.mjs v0.2.1 --check
```

若没有该 Tag 的工作流记录，可在上述固定工作副本中通过已登录的 GitHub CLI 恢复发布；执行 `node scripts/publish-release.mjs v0.2.1` 会进行相同校验并创建 Release。

发布成功以 Actions 或本地发布命令的结果及远端 Release 为准。本地验证只证明已运行的部分，不能提前保证远端成功。需要更新已安装服务时，使用同一 `release_sha`，按 [macOS 服务更新](service-composition.md#更新已安装的-macos-服务) 单独部署。
