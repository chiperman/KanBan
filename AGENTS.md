## Agent 工作约定

### 工作入口

先读相关规则，沿实际调用链核对代码。历史从 Git 查询，不能替代当前需求或本次授权。

| 工作范围 | 参考 |
| --- | --- |
| 开发环境与命令 | [本地运行](README.md#本地运行) · [验证](README.md#开发与验证) |
| 业务术语、财务口径、数据与身份边界 | [业务规则](CONTEXT.md) · [架构与数据流](docs/architecture.md) |
| 界面、交互与介绍页 | [设计规范](DESIGN.md) · [界面与交互](docs/ui.md) |
| 来源、授权与插件 | [来源与插件](docs/operations/plugin-development.md) |
| 部署、采集与恢复 | [运维](docs/deployment.md) |
| 协作与发版 | [贡献指南](.github/CONTRIBUTING.md) · [更新日志](CHANGELOG.md) |

### 开发与维护

- 小改直接实施。复杂改动先在会话中明确范围和验收，不强制另建规格或任务文档。
- 沿用现有术语。实现与现行规则冲突时指出差异和依据，不静默覆盖或凭旧记录恢复功能。
- 一项规则只在所属文档维护，其他入口用链接引用。移动或删除文档后检查仓库内引用、锚点、应用和介绍页链接。
- 跨会话未完成事项只放在[待办](docs/backlog.md)，执行前复核，完成后移除。临时调查放 `tmp/<topic>/`，截图和日志放 `output/<topic>/`。
- 未经授权不提交。获授权后，在提交正文记录原因、行为变化、实际验证和未验证范围。

### Git 与合并

- 修改文件前用 `git status -sb` 和 `git worktree list` 核对分支与工作树。禁止在 `main` 上开发、直接提交或推送，所有变更通过 PR 合入 `main`。
- 每个完整需求从最新 `origin/main` 建一个集成分支和独立工作树，续做时复用。多个 Codex 可各用独立临时分支和工作树并行，不切换其他会话的工作树。
- 小步提交并定向验证，提交前核对当前分支和暂存范围。由唯一负责人汇总到集成分支，同步最新主线、完成全量检查和整体验收后，只向 `main` 提一个 PR。
- 本仓库试行统一调度，团队协调的待合并 PR 最多 3 个。已有 PR 照常推进，满额时继续在分支开发，等有空位再提 PR。
- 涉及财务、安全或迁移的改动由未参与实现者独立审查，必要时单独提 PR。
- 本地更新用 `git pull --ff-only`，分支同步 `main` 用 rebase。合并方式和必需检查见[检查与合并](.github/CONTRIBUTING.md#检查与合并)。
- 合并后核对 `main` 没有多父提交，清理本次已合并的临时分支。合并与发布分开，整批合并完成后按授权统一部署并验证。

### 测试纪律

- 按影响范围验证，不为小改运行无关构建或测试。仅改文档时检查事实与引用。
- 未经用户要求，不主动新增测试文件；只在既有相关测试因本次改动报错时同步修正。
- [离线检查](README.md#开发与验证)不启动浏览器。浏览器验收或新增测试以用户明确要求的范围为准，不恢复通用 E2E 套件。

### 设计开发

复用现有组件和 Token。上游核对和验收范围遵循[设计规范](DESIGN.md#变更与验证)。

使用 UI SDK 前，遵循 `ui-sdk` 技能指引（若已安装），并阅读 `node_modules/@ui-sdk/react/docs/llms.txt`。自建组件时，再按标题搜索同目录下的 `core.md`，并阅读 `rendering.md`。

### 产品体验

开发或评审面向用户的功能时，优先检查以下三点，并在本次任务范围内落实：

- **操作流畅、符合直觉**：围绕用户目标组织信息与流程，让用户清楚当前位置、主要动作和操作结果。沿用一致的术语、控件与交互，减少不必要的步骤、重复输入和记忆负担；优先通过布局与交互表达含义，避免用多余标签和说明弥补设计问题。
- **异常清楚、能够恢复**：区分加载中、无数据、部分可用和失败；用用户能理解的语言说明发生了什么、对当前任务和数据有何影响、下一步能做什么，并提供与实际原因匹配的恢复入口。尽量保留已输入内容和可用数据，不把原始技术报错或笼统的“操作失败”作为唯一反馈；原因不明时如实说明，不猜测、不暗示成功。
- **遇到问题能快速联系与反馈**：提供位置稳定、容易找到的联系与问题反馈入口，无法自行恢复的异常应能直接到达。优先复用已有渠道，允许用户附带必要的问题上下文；诊断信息应脱敏，不自动发送敏感数据。

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
