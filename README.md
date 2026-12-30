# KanBan 个人资产看板

KanBan 在自己的设备上汇总投资资产，供一位所有者查看持仓、记录资金进出、分析收益。外部账户只做读取。记账和更正保存在本机，不会向券商、交易所或钱包下单、转账或签名。

[交互介绍](https://chiperman.github.io/KanBan/) · [更新日志](CHANGELOG.md) · [报告问题](https://github.com/chiperman/KanBan/issues) · [私下报告安全问题](.github/SECURITY.md)

## 从哪里看

| 页面 | 可以做什么 |
| --- | --- |
| 总览 | 查看总资产、今日变动和趋势，选择区间查看变动来源，按日期回看来源快照 |
| 资产 | 按来源和类型筛选持仓，搜索标的，查看账户、证券 K 线和手工余额，新增或管理来源 |
| 收益 | 切换全部账本、美股、A股和虚拟货币，比较收益率与指数，查看月历和年历，记账、导入和核对历史 |
| 设置 | 调整显示偏好，管理登录方式、数据检查、备份恢复和插件市场 |

总览、资产和收益共用美元、人民币、港币显示及隐藏金额开关。入金也会增加总资产，判断投资表现请看「收益」。计算口径见[业务规则](CONTEXT.md)。

支持长桥、Binance、OKX、Bitget、BIT / Matrixport、Ethereum 和 BNB 观察钱包。CoinGecko 提供参考价格。可以[接入账户或手工记录余额](docs/operations/plugin-development.md#接入资产来源)。安装第三方插件会在本机执行其代码，安装前请先了解[来源与权限](docs/operations/plugin-development.md#来源分类与安装入口)。

## 本地运行

使用 [Node.js 24.15.0](.node-version) 和 [pnpm 11.25.0](package.json)，安装时会[核对版本](scripts/check-toolchain.mjs)。接入长桥时，请在运行 KanBan 的机器上安装并登录[长桥 CLI](docs/operations/plugin-development.md#长桥连接与行情)。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

打开 [localhost:3000](http://localhost:3000/)。可先用[虚构总览](http://localhost:3000/?mode=demo)和[插件预览](http://localhost:3000/settings?view=plugins&mode=demo)体验，无需接入账户。独立[介绍页](landing/index.html)也可直接打开，演示数据与应用隔离。

首次使用真实数据时，在私有入口设置所有者 Passkey。使用加密存储或备用登录前，按[本机配置](docs/deployment.md#本机配置)准备 `.env.local`。不要将凭证、密钥、数据库或真实持仓截图提交到仓库。长期运行请按 [macOS 安装说明](docs/deployment.md#永久运行副本)使用独立目录。

## 开发与验证

| 命令 | 用途 |
| --- | --- |
| `pnpm exec next typegen` | 新检出或清理 `.next/` 后，单独运行类型检查前生成路由类型 |
| `pnpm test` | 依次执行 `pnpm typecheck`、[`pnpm design:lint`](scripts/lint-design-tokens.mjs)、[`pnpm test:unit`](scripts/run-unit-tests.mjs)，不启动浏览器 |
| `pnpm build` / [`pnpm start`](scripts/run-local-next.mjs) | 构建应用和官方集成，使用已有产物启动服务。开发启动也会先构建集成 |
| `pnpm landing:build --check` | 核对独立介绍页的 UI SDK 控件、许可证和 Radix 配色样式。需要重新生成时运行 `pnpm landing:build` |
| `pnpm ci:verify` | 在临时数据目录中执行[完整应用验证](.github/CONTRIBUTING.md#检查与合并)，包括介绍页、生产构建和官方集成 |

## 文档

- **开发**　[工作约定](AGENTS.md) · [架构与数据流](docs/architecture.md) · [设计规范](DESIGN.md) · [未完成事项](docs/backlog.md)
- **接入与运维**　[来源与插件开发](docs/operations/plugin-development.md) · [同花顺接入教程](docs/operations/tonghuashun.md) · [部署、备份与恢复](docs/deployment.md)
- **协作与发布**　[贡献指南](.github/CONTRIBUTING.md) · [应用发版](.github/CONTRIBUTING.md#应用发版)

项目代码采用 [MIT 许可证](LICENSE)。字体、图标、设计参考与第三方代码见[第三方声明](docs/third-party-notices.md)。
