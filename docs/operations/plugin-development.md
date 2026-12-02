# 集成开发说明

KanBan 的插件入口分为官方集成、社区收录和外部插件。官方集成随应用构建，社区收录由维护者登记插件仓库，外部插件通过明确的 GitHub Release 地址或本地 `.tar.gz` 包导入。本页说明插件格式、安装校验和运行边界。

第三方代码会在运行 KanBan 的电脑上以独立进程执行。社区收录只表示维护者登记了来源和发布目录，不代表 KanBan 审核、签名或保证插件安全。安装前必须确认发布者、仓库、Release、许可证、能力和 SHA-256，并使用独立测试账户和凭证。

如果希望将一个新平台加入官方版本，应提交源码 PR。维护者会审查只读权限、依赖、账户身份、快照口径和错误边界；通过 CI 后，代码随 KanBan 应用版本一起发布。官方集成的用户界面只展示平台、版本、状态和源码仓库链接。目录级别与核心解耦，发布级别仍受 KanBan 版本控制。

官方构建会把 `plugins/` 下的集成编译到 `dist/plugins/packages/`。用户安装包写入正式数据目录中的独立 `data/source-plugins/` 子目录，注册表只管理外部插件的版本、来源、能力、哈希和启用状态。读取注册表时只校验外部登记，官方集成始终来自应用构建。生产运行时合并加载官方包和启用的外部包。独立进程用于隔离供应商实现和保留长桥 OAuth 状态，但它不是操作系统安全沙箱。

## 来源分类与安装入口

| 分类 | 代码来源 | 信任标记 | 用户入口 |
| --- | --- | --- | --- |
| 官方集成 | KanBan 构建产物 | 官方维护 | 随应用提供，不能安装或覆盖 |
| 社区收录 | `plugins/registry.json` 登记的第三方仓库 | 已收录 | 插件市场读取目录，确认后安装 |
| 外部插件 | 开发者提供的公开 GitHub Release 或本地包 | 未审核 | “从 GitHub 安装”或“导入插件包” |

GitHub 和本地是安装来源，不是额外的市场分类。第三方插件 ID 必须使用未被官方占用的 `plugin:<名称>` 命名空间。

每个安装流程都先读取并校验清单，再根据来源显示发布者、仓库、Release、许可证、声明能力和 SHA-256，最后要求用户确认。服务端复核预览绑定的包，校验适用的版本、发布来源、清单和包哈希，下载后拒绝路径穿越、符号链接、特殊文件、重复文件、大小超限、协议不匹配、清单入口越界、官方 ID 冒充和初始化握手不匹配。安装完成后原子更新 `registry.json`，失败时清理暂存目录并保留原注册表。

注册表为每个已安装版本保存发布来源、声明能力、包 SHA-256 和解包后的文件指纹。回滚会校验目标版本的文件与启动握手，然后切换当前版本。卸载先移除登记，再清理插件目录内的各版本文件；账户、凭证与历史继续保留。

## 创建和验证

在本仓库的功能分支中创建目录；外部贡献者先在自己的 KanBan Fork 中创建，再提交 PR。可以复制 [`plugins/template/`](../../plugins/template/) 后改名为 `plugins/<provider>/` 作为起点，但必须按当前协议实现并补齐真实的只读权限校验：

```text
plugins/<provider>/
├── manifest.json       # 稳定 ID、版本、能力和入口
└── src/
    └── main.ts        # stdio 进程入口
```

入口清单中的 `entry` 使用 `.mjs`，源码入口使用同名 `.ts`。构建器会把入口及其本地依赖编译到 `dist/plugins/packages/<provider>/`，并拒绝依赖 `src/server/`。运行时通过 `plugins/sdk/stdio-server.ts` 提供的 `serveAssetSourcePlugin` 接收逐行 JSON-RPC 2.0 请求，插件实现 `AssetSourcePlugin` 的 `read`、`authorize`、`revalidate`，需要服务能力时再实现受限的 `call`。

stdout 只能输出协议消息，调试信息写 stderr，不能输出凭证。普通请求最多运行 60 秒，响应缓冲最多 8 MiB；超时或取消时核心可以终止进程。

新增官方集成要同步三个位置：

1. `plugins/<provider>/manifest.json` 和对应源码目录；
2. [`src/server/asset-source-plugins/official.ts`](../../src/server/asset-source-plugins/official.ts) 的运行白名单；
3. [`plugins/official.json`](../../plugins/official.json) 的设置页演示元数据。

第二、三处必须使用相同的稳定 ID。`pnpm plugins:verify` 会在 CI 中拒绝清单不一致、构建包缺失或初始化握手不匹配的改动。

不要把数据库句柄、应用加密密钥或交易能力交给集成。权限只允许 `account`、`positions`、`market-data` 和 `public-address`；不能声明或调用交易、划转、提现和签名能力。只读声明不能证明用户提供的 API Key 真的没有额外权限，因此测试时仍需使用专用测试凭证。

## 清单和表单

```json
{
  "id": "plugin:my-provider",
  "version": "1.0.0",
  "protocolVersion": 1,
  "entry": "plugins/<provider>/src/main.mjs",
  "capabilities": ["assets.read", "authorization.preview", "authorization.revalidate"],
  "metadata": {
    "summary": "读取示例平台的现货账户与余额。",
    "publisher": "开发者名称",
    "homepage": "https://github.com/your-name/my-provider",
    "license": "MIT"
  },
  "description": {
    "label": "My Provider",
    "fields": [
      { "id": "apiKey", "label": "只读 API Key", "control": "text", "required": true }
    ],
    "previewScope": "现货账户及余额；不支持合约。"
  }
}
```

第三方 ID 使用 `plugin:<名称>`，官方清单不会把它当成官方集成；只有用户显式确认安装并启用后，生产运行时才会加载它。字段只描述数据，不执行集成提供的 HTML 或浏览器脚本；完整清单约束以[清单验证器](../../src/server/asset-source-plugins/manifest.ts)和[协议类型](../../plugins/sdk/protocol.ts)为准。

## 授权和快照

授权结果应包含稳定的供应商账户身份、只读权限、明确的账本归属和首次真实快照。账户 ID 不能使用 API Key 或其指纹冒充。预览与确认时重新读取，账户、权限和范围必须一致。

金额、数量和汇率使用十进制字符串，不能使用浮点数或科学计数法。缺价保持 `null`，不能补零；覆盖未知或部分支持时使用 `unknown` / `partial` 并说明产品范围；读取失败不能伪造空账户。平台权威总额与已包含的持仓明细不能重复相加。财务口径以 [CONTEXT](../../CONTEXT.md) 为准，快照结构见[资产合同](../../src/server/ports/assets.ts)和[快照校验器](../../src/server/asset-source-plugins/snapshot-validation.ts)。

## 进入官方版本

第三方插件不能通过压缩包、GitHub Release、社区目录或设置页占用官方 ID。若希望官方支持：

1. 将源码、清单和必要的离线测试放入本仓库的独立集成目录；
2. 提交 PR，说明供应商权限、账户范围、数据口径和已知限制；
3. 通过类型检查、离线单测、构建和安全审查；
4. 由维护者合入，随下一版 KanBan 一起构建和发布。

应用构建会生成 `dist/plugins/packages/`，生产运行时从该目录加载官方集成。用户安装包放在 `data/source-plugins/`，可独立启用、停用、更新、卸载和回滚。官方集成仍随应用版本发布，用户不通过插件市场覆盖官方实现。

独立进程只是代码组织和运行生命周期边界，不是安全沙箱。任何进入官方版本的集成都必须按“会接触所有者凭证”的高风险代码审查；开发者验证未审查的实现时应使用隔离数据目录和测试凭证。
