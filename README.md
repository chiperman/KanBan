# KanBan 个人资产看板

KanBan 在自己的设备上汇总投资资产，供一位所有者查看持仓、记录资金进出、分析收益。外部账户只做读取。记账和更正保存在本机，不会向券商、交易所或钱包下单、转账或签名。

[交互介绍](https://chiperman.github.io/KanBan/) · [更新日志](CHANGELOG.md) · [报告问题](https://github.com/chiperman/KanBan/issues) · [私下报告安全问题](.github/SECURITY.md)

## 从哪里看

| 页面 | 可以做什么 |
| --- | --- |
| 总览 | 查看总资产、今日变动和趋势，选择区间查看变动来源，按日期回看来源快照 |
| 资产 | 按来源和类型筛选持仓，搜索标的，查看账户、证券 K 线和手工余额，新增或管理来源 |
| 收益 | 切换全部账本、美股、A股和虚拟货币，比较收益率与指数，查看月历和年历，记账、导入和核对历史 |
| 会话 | 在桌面端搜索和继续资产助手对话，展开工具调用和计算依据 |
| 设置 | 调整显示偏好，管理登录方式、模型服务、数据检查、备份恢复和插件市场 |

总览、资产和收益共用美元、人民币、港币显示及隐藏金额开关。入金也会增加总资产，判断投资表现请看「收益」。计算口径见[业务规则](CONTEXT.md)。

支持长桥、Binance、OKX、Bitget、BIT / Matrixport、Ethereum 和 BNB 观察钱包。CoinGecko 提供参考价格。可以[接入账户或手工记录余额](docs/operations/plugin-development.md#接入资产来源)。安装第三方插件会在本机执行其代码，安装前请先了解[来源与权限](docs/operations/plugin-development.md#来源分类与安装入口)。

## 本地运行

使用 [Node.js 24.15.0](.node-version) 和 [pnpm 11.25.0](package.json)，安装时会[核对版本](scripts/check-toolchain.mjs)。仅使用长桥 CLI 无需编译原生扩展。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

打开 [localhost:3000](http://localhost:3000/)。可先用[虚构总览](http://localhost:3000/?mode=demo)和[插件预览](http://localhost:3000/settings?view=plugins&mode=demo)体验，无需接入账户。独立[介绍页](landing/index.html)也可直接打开，演示数据与应用隔离。

首次使用真实数据时，在私有入口设置所有者 Passkey。使用加密存储或备用登录前，按[本机配置](docs/deployment.md#本机配置)准备 `.env.local`。不要将凭证、密钥、数据库或真实持仓截图提交到仓库。长期运行请按 [macOS 安装说明](docs/deployment.md#永久运行副本)使用独立目录。

### 连接资产助手

在桌面端「设置 → AI 助手」分别添加 Magpie、本地模型或其他兼容 OpenAI Chat Completions 的服务。填写名称、地址和可选的 API Key，获取列表或手填默认模型 ID。地址以运行 KanBan 的电脑为准，具体要求见[模型服务](docs/deployment.md#模型服务)。

点击输入框下方的服务名和模型名，可以搜索并切换模型。回答中也能切换，下一条消息才使用新选择。可以同时打开多段会话提问，切换会话或收起悬浮窗时，原来的回答会在当前标签页继续生成。

输入 `/` 可在光标处加入功能标签，输入 `@` 可引用账本、账户或持仓。选「价格试算」后，点「选择持仓」或直接输入代码，再写「下跌 10%」。想同时核对当前市值，可再输入 `/` 选「看持仓」，然后一起发送。记账一次单独处理一笔，核对卡片后再保存。

在工作台右下角打开助手，试着问「最近 30 天美股扣除出入金后赚了多少」。点回答下方的快捷问题可直接追问。问「本月美股出入金明细」可逐条核对已有记录，「对比各账本近 30 天收益率」可看图和底层读数。输入「今天美股入金了 500 美元」或「补记昨天美股估值 12000 美元」会生成一张可修改的卡，点「确认保存」才写入本机账本。

记账仅限现有出入金和估值。助手不查询或记录买卖、分红，也不下单。历史持仓仅覆盖已有明细的日期。行情、新闻标题与财报需要相应服务可用。可在设置中保存长期偏好或启用站内日报、周报和风险提醒。在浮窗「更多操作 → 报告与提醒」或历史会话页的铃铛中查看。模型可能通过网关访问外部服务，发送前请了解[数据范围](CONTEXT.md#身份与隐私)。

## 开发与验证

| 命令 | 用途 |
| --- | --- |
| `pnpm exec next typegen` | 新检出或清理 `.next/` 后，单独运行类型检查前生成路由类型 |
| `pnpm test` | 依次执行 `pnpm typecheck`、[`pnpm design:lint`](scripts/lint-design-tokens.mjs)、[`pnpm test:unit`](scripts/run-unit-tests.mjs)，不启动浏览器 |
| `pnpm build` / [`pnpm start`](scripts/run-local-next.mjs) | 构建应用和官方集成，使用已有产物启动服务。开发启动也会先构建集成 |
| `pnpm landing:build --check` | 核对独立介绍页的 UI SDK 控件和许可证。需要重新生成时运行 `pnpm landing:build` |
| `pnpm ci:verify` | 在临时数据目录中执行[完整应用验证](.github/CONTRIBUTING.md#检查与合并)，包括介绍页、生产构建和官方集成 |

## 文档

- **开发**　[工作约定](AGENTS.md) · [架构与数据流](docs/architecture.md) · [设计规范](DESIGN.md) · [未完成事项](docs/backlog.md)
- **接入与运维**　[来源与插件开发](docs/operations/plugin-development.md) · [部署、备份与恢复](docs/deployment.md)
- **协作与发布**　[贡献指南](.github/CONTRIBUTING.md) · [应用发版](.github/CONTRIBUTING.md#应用发版)

项目代码采用 [MIT 许可证](LICENSE)。字体、图标、设计参考与第三方代码见[第三方声明](docs/third-party-notices.md)。
