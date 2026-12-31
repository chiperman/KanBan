import { randomBytes } from "node:crypto";
import { createServer, type ServerResponse } from "node:http";
import { once } from "node:events";
import { tzzbClientName } from "@/shared/tzzb-preview";
import { callbackCode, clientName, observationName, finishGrant, startGrant, type Grant, type PreviewMode, type Outcome } from "./oauth";
import { failureCategory, PreviewError } from "./positions";

const waitMs = 30 * 60_000;
const management = "https://tzzb.10jqka.com.cn/pc/index.html#/mcpConnect";

function escape(value: string) {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

function page(response: ServerResponse, title: string, lines: string[], action?: string) {
  const items = lines.map(line => "<li>" + escape(line) + "</li>").join("");
  const footer = action
    ? '<form action="' + action + '" method="post"><button>前往同花顺授权</button></form>'
    : '<a href="' + management + '" rel="noreferrer">在同花顺检查已授权应用</a>';
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  response.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>同花顺投资账本 · KanBan</title>
<style>
:root{color-scheme:light dark}body{font:16px/1.6 system-ui,"PingFang SC",sans-serif;margin:8vh auto;max-width:34em;padding:0 24px}
h1{font-size:24px;margin:12px 0 20px}small,footer{font-size:14px;opacity:.72}
ul{list-style:none;padding:0;margin:0 0 24px;font-variant-numeric:tabular-nums}
li{border-bottom:.5px solid color-mix(in srgb,currentColor 18%,transparent);padding:10px 0;overflow-wrap:anywhere}
button{background:CanvasText;color:Canvas;font:inherit;border:0;border-radius:10px;cursor:pointer;padding:10px 20px}
a{color:inherit}footer{margin-top:20px}
</style><main><small>KanBan　/　同花顺投资账本</small><h1>${escape(title)}</h1>
<ul>${items}</ul>${footer}<footer>令牌与持仓明细不写入磁盘，不写入 KanBan 正式账本。</footer></main></html>`);
}

function redirect(response: ServerResponse, location: string) {
  response.writeHead(303, { Location: location });
  response.end();
}

function returnToKanBan(response: ServerResponse) {
  const nonce = randomBytes(16).toString("base64");
  response.setHeader("Content-Type", "text/html; charset=utf-8");
  response.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; script-src 'nonce-" + nonce + "'");
  response.end('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>KanBan · 同花顺投资账本</title>' +
    '<p>请返回 KanBan 查看结果。可以关闭此页。</p><script nonce="' + nonce + '">window.close()</script></html>');
}

// Only the plugin receives the OAuth callback. Never forward the code to Next.
export async function preview(signal: AbortSignal, notify: (event: { url: string } | { phase: "finishing" }) => void,
  mode?: PreviewMode): Promise<Outcome> {
  signal.throwIfAborted();
  const retain = typeof mode === "function";
  const web = typeof mode === "object";
  const name = web ? tzzbClientName(mode.production) : retain ? observationName : clientName;
  const server = createServer({ requestTimeout: 8000, headersTimeout: 5000 });
  server.listen({ port: retain ? 3000 : 0, host: "127.0.0.1", signal });
  try { await once(server, "listening", { signal }); }
  catch { return { ok: false, lines: [retain ? "无法监听本机开发端口 3000，请检查端口占用。" : "本机回调端口不可用。"], diagnostic: { stage: "callback", category: "unavailable" } }; }
  const address = server.address();
  if (!address || typeof address === "string") throw new PreviewError("本机端口不可用。");
  const host = "127.0.0.1:" + address.port;
  const origin = "http://" + host;
  const begin = "/begin/" + randomBytes(24).toString("base64url");
  const done = "/result/" + randomBytes(24).toString("base64url");
  let grant: Grant | undefined;
  let started = false;
  let pending: Promise<Outcome> | undefined;
  const completed = Promise.withResolvers<Outcome>();
  const returned = Promise.withResolvers<void>();
  let invalidCallback = false;
  const stop = (reason: string, issue: Outcome["issue"], diagnostic: Outcome["diagnostic"]) => {
    if (!pending) completed.resolve({ ok: false, lines: web ? [] : [reason], issue, diagnostic });
  };
  const cancelled = () => stop("已取消授权。", "cancelled", { stage: "callback", category: "cancelled" });
  const deadline = setTimeout(() => stop("未收到本人确认，临时入口已过期。", "expired",
    { stage: "callback", category: invalidCallback ? "invalid" : "timeout" }), web ? 5 * 60_000 : waitMs);
  signal.addEventListener("abort", cancelled, { once: true });

  server.on("request", (request, response) => {
    const route = request.url ?? "";
    response.setHeader("Cache-Control", "no-store, private");
    response.setHeader("Referrer-Policy", route === "/" ? "same-origin" : "no-referrer");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Content-Security-Policy",
      "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; style-src 'unsafe-inline'; form-action 'self' https://tzzb.10jqka.com.cn");
    const reject = (status: number) => { response.writeHead(status); response.end(); };
    if (request.headers.host !== host) return reject(403);
    if (!web && request.method === "GET" && route === "/" && !started) {
      return page(response, retain ? "华林证券跨日只读核对" : "华林证券持仓核对", [
        "先查询账户列表。仅核对明确标注华林证券的普通账户，未标注券商时停止，不查询持仓。",
        "只同意 tools.read。若出现交易或转账权限，请取消。",
        "官方连接名称　" + name,
        ...(retain ? [
          "授权后按需自动续取访问令牌，核对持仓、行情、可用资金与券商同步时间。",
          "仅在进程内存中保留对比基准和令牌，最长 24 小时。结束后申请撤销两类令牌。",
          "验证期间请保持手机投资账本关闭，不要手动同步或上传。无需交易。",
        ] : ["核对后立即申请撤销本次访问令牌。"]),
      ], begin);
    }
    if (route === begin && !started && (web ? request.method === "GET" :
      request.method === "POST" && request.headers.origin === origin)) {
      started = true;
      const grantMode = web ? mode : retain;
      void startGrant(origin + "/callback", signal, grantMode).then(value => {
        grant = value;
        redirect(response, value.authorizationUrl.href);
      }).catch(error => {
        const line = error instanceof PreviewError ? error.message : "未能建立同花顺连接，请稍后重试。";
        if (web) returnToKanBan(response);
        else page(response, "未开始授权", [line]);
        stop(line, "connection", { stage: "preparation", category: failureCategory(error) });
      });
      return;
    }
    if (request.method !== "GET") return reject(403);
    if (route === done && pending) {
      if (web) {
        response.once("finish", returned.resolve);
        return returnToKanBan(response);
      }
      void pending.then(outcome => {
        page(response, outcome.ok ? "持仓核对完成" : "持仓核对未完成", outcome.lines);
        completed.resolve(outcome);
      });
      return;
    }
    if (!grant || !route.startsWith("/callback?")) return reject(404);
    const query = new URLSearchParams(route.slice("/callback?".length));
    const code = callbackCode(query, grant.state);
    if (code === null) { invalidCallback = true; return reject(400); }
    clearTimeout(deadline);
    if (code) notify({ phase: "finishing" });
    const declined = query.get("error") === "access_denied";
    pending = code ? finishGrant(grant, code, signal, mode).catch((): Outcome => ({
      ok: false, issue: web ? "revokeLocal" : "revoke", lines: ["连接未完成，请在同花顺「已授权应用」检查并撤回 " + name + "。"],
    })) : Promise.resolve<Outcome>({
      ok: false, issue: declined ? "cancelled" : "connection",
      diagnostic: { stage: "callback", category: declined ? "cancelled" : "denied" },
      lines: [declined ? "已取消授权，未查询账户。" : "授权回调未完成。"],
    });
    grant = undefined;
    redirect(response, done);
    // A closed tab must never prevent token cleanup.
    void pending.then(outcome => {
      if (web) void returned.promise.then(() => completed.resolve(outcome));
      setTimeout(() => completed.resolve(outcome), 5000).unref();
    });
  });
  try {
    notify({ url: origin + (web ? begin : "/") });
    return await completed.promise;
  } finally {
    clearTimeout(deadline);
    signal.removeEventListener("abort", cancelled);
    server.close();
    server.closeIdleConnections();
  }
}
