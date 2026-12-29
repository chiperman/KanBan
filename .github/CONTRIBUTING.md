# 贡献与发布

按 [README](../README.md#本地运行)准备环境。安全问题请[私下报告](SECURITY.md)。代码采用 [MIT 许可证](../LICENSE)，引入第三方资源时核对原许可并更新[第三方声明](../docs/third-party-notices.md)。

## 提交 PR

用 [PR 模板](pull_request_template.md)说明行为变化、验证结果、未验证风险及数据迁移或回退影响。不要提交本机配置、凭证、数据库、真实持仓、原生二进制或运行日志。

- 纯文档改动核对事实和引用。改代码通常运行 [`pnpm test`](../README.md#开发与验证)，涉及构建或发布产物时再运行 `pnpm build`。
- 修改官方集成、共享 SDK 或打包逻辑时运行 `pnpm plugins:verify`，说明协议、权限、数据口径、版本及限制。提交要求见[插件开发](../docs/operations/plugin-development.md#创建和验证)。
- 改动界面或介绍页时遵循[设计验证要求](../DESIGN.md#变更与验证)。有用户可见变化时，在 [CHANGELOG](../CHANGELOG.md) 的 `Unreleased` 记录实际影响。

## 检查与合并

公开仓库只用 GitHub 托管的运行器。合并前更新分支、解决讨论，通过应用验证、[依赖审查](workflows/dependency-review.yml)、[CodeQL](workflows/codeql.yml) 和 [长桥 CLI 检查](workflows/native.yml)。不得引入高危及以上依赖或代码安全问题，管理员也不得绕过检查。

[应用 CI](workflows/ci.yml) 始终校验版本和日志。只有 PR 可以缩小验证范围，规则见[范围判断脚本](../scripts/ci-scope.mjs)。

- 仅修改根目录 Markdown、`LICENSE` 或 `docs/` 下的 Markdown 时，跳过依赖安装和应用验证。
- 修改已列明的独立介绍页文件或 [控件生成脚本](../scripts/build-landing-tabs.mjs)，可同时修改上述文档，执行锁定依赖安装和 `pnpm landing:build --check`。
- 其他改动（包括共享的 `landing/assets/brands/`、工作流和依赖）、空差异、范围判断失败、推送到 `main` 和手动运行都执行全量验证。改名同时检查新旧路径。

长桥检查在 Linux 上确认已移除原生组件并离线验证 CLI 读取。为兼容 GitHub 的必需检查配置，任务暂沿用 `Rust native checks` 名称。PR 的应用单测与长桥检查按[同一文件规则](../scripts/run-unit-tests.mjs)分组，长桥 CLI 用例只在独立检查执行。主线应用 CI 是手动部署的校验依据，与手动运行、本地默认命令一样保留全部单测。

[`pnpm ci:verify`](../scripts/ci-verify.mjs) 使用临时数据目录，锁定依赖安装后核对介绍页控件与许可证、生成路由类型、检查类型与设计规则、运行单测、构建应用，再用 `pnpm plugins:verify --built` 验证本次产物。Actions 直接用 Node 启动该脚本，将首次安装计入耗时。日志按阶段输出命令、结果和毫秒数，失败时保留子进程退出状态。

`main` 保持线性历史。默认 Squash merge，要保留独立提交时用 Rebase merge。禁止 Merge Commit、强推或删除 `main`。单人维护不强制独立审批，外部贡献由维护者审阅。

## 应用发版

1. 将本批用户可见变化写成 `Unreleased` 下的列表条目。执行 [`pnpm release:check`](../scripts/release.mjs) 校验版本、日期和章节顺序。该检查允许空的 `Unreleased`。
2. 确定版本后执行 `pnpm release:prepare <X.Y.Z>`。新版本须高于当前版本，待发布章节须有条目。脚本按上海日期生成版本章节，更新 `package.json`，保留空的 `Unreleased`，不提交、不发布。
3. 用 `pnpm --silent release:notes vX.Y.Z` 检查发布正文。指定标签时，版本必须匹配且 `Unreleased` 必须为空。合入 `main` 后，确认目标提交最新的 `push/main` 检查 CI、CodeQL 和 Longbridge CLI 全部成功。
4. 获准发布后，推送指向该提交的附注标签 `vX.Y.Z`。[Release 工作流](workflows/release.yml)核对远端标签、提交和检查结果，使用对应日志章节创建 GitHub Release 并读回确认。

远端已有标签时，可在该提交的干净工作副本中运行 [`node scripts/publish-release.mjs vX.Y.Z --check`](../scripts/publish-release.mjs) 只读核对。已有同名 Release 内容或状态不一致时停止，不覆盖。

[介绍页](workflows/pages.yml)随 `main` 上的 `landing/` 或其发布工作流变更部署，也可手动触发。[已安装的 macOS 服务](../docs/deployment.md#更新已安装的-macos-服务)单独更新。
