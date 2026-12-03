# 认证访问入口

默认运行于 localhost HTTP。HTTPS 或反向代理部署必须显式设置 `PAD_PUBLIC_ORIGIN=https://实际主机名[:端口]`（纯 origin，无路径、末尾斜线、用户名）。该配置确定 WebAuthn origin/RP-ID 和公开入口的认证 Cookie Secure 标志。认证传输以部署配置和受允许的本机浏览器来源为准。

HTTP 仅支持 localhost、127.0.0.1、[::1]。非本机部署使用 HTTPS；反向代理须阻止外部直接访问后端 HTTP 端口。切换主机名不能跨 RP-ID 复用凭证。

会话 Cookie 为 HttpOnly、SameSite=Lax、浏览器会话有效期；挑战 Cookie 为 HttpOnly、SameSite=Strict、五分钟有效期。认证 Cookie 名称分别为 `pad_session_<port>` 和 `pad_webauthn_challenge_<port>`，使用 Next 设置的实际监听端口 `PORT`（未设置时为 3000），使同一主机上不同端口的本地实例独立登录、退出和处理挑战。读取、设置与清除均使用相同名称，不读取或清除旧的无端口 Cookie；首次切换须重新登录，不改变账户凭证、RP-ID 或资产数据。HTTPS 下设置与删除均携带 Secure。登录失败会清理挑战 Cookie；服务端单次消费独立约束重放。会话与挑战保存在单进程内存中，重启失效；不支持同一访问入口后无共享状态的多实例认证部署。

写接口在解析请求或修改状态前拒绝异源 `Origin` 和 `Sec-Fetch-Site: cross-site`，防止同站点不同端口的页面借用会话。配置公开入口后，允许其 origin 以及本机 `localhost`、`127.0.0.1`、`[::1]` 的 HTTP origin。本机端口以应用监听的 `PORT` 为准，默认 3000。未配置 `PAD_PUBLIC_ORIGIN` 时使用请求 URL 的 origin；不带浏览器来源头的本机客户端仍须通过各接口原有的认证和校验。TOTP 登录在本机 HTTP 入口使用普通 Cookie，在 HTTPS 入口使用 `Secure` Cookie。配置公开入口后，无浏览器 `Origin` 的请求按公开入口设置 Cookie。Passkey 仍使用 `PAD_PUBLIC_ORIGIN` 对应的 WebAuthn origin 和 RP-ID。OAuth 回调按原有 state 与 PKCE 流程验证。

## 验证入口

现有 [专项脚本](../../scripts/check-https-auth.mjs) 可在已构建的隔离副本中通过 `node scripts/check-https-auth.mjs` 运行，使用临时 TLS 代理和 Chromium 虚拟认证器检查注册、登录、失败清理及退出。证书、密钥与测试数据在临时目录生成并清理，不访问所有者凭证；它不在 `pnpm test` 中，也不代表真实域名证书或反向代理已经验收。

现有离线认证单测在 [passkey-auth.test.ts](../../src/server/auth/passkey-auth.test.ts)，验证范围见 [测试纪律](../../AGENTS.md#测试纪律)。
