import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { lookupSession, onSessionInvalidated } from "./session";

// A TOTP proves identity but not location. Only a browser on this machine
// can return the one-use challenge directly, outside the dashboard proxy.
export async function challengeLoopbackSession(token: string, origin: string) {
  const challenge = randomBytes(24).toString("base64url");
  const server = createServer({ requestTimeout: 3000, headersTimeout: 3000 });
  const expiresAt = Date.now() + 10_000;
  let active = true;
  let unwatch = () => undefined as void;
  const close = () => {
    active = false;
    clearTimeout(timer);
    unwatch();
    server.close();
    server.closeAllConnections();
  };
  const timer = setTimeout(close, 10_000);
  timer.unref();
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error();
    const { port } = address;
    unwatch = onSessionInvalidated(token, close);
    if (!active) return;
    server.on("request", (request, response) => {
      response.setHeader("Cache-Control", "no-store");
      response.setHeader("Connection", "close");
      const reject = () => { response.writeHead(403); response.end(); };
      if (request.method !== "POST" || request.url !== "/" || request.headers.host !== "127.0.0.1:" + port ||
          request.headers.origin !== origin || request.headers["content-length"] !== String(challenge.length) ||
          request.headers["transfer-encoding"] || request.headers.cookie) return reject();
      let body = "";
      request.setEncoding("utf8");
      request.on("data", chunk => { body += chunk; });
      request.on("end", () => {
        const session = lookupSession(token, new Date());
        if (!active || !session || Date.now() >= expiresAt || body !== challenge) return reject();
        active = false;
        session.loginOrigin = origin;
        response.once("finish", close);
        response.writeHead(204, { "Access-Control-Allow-Origin": origin });
        response.end();
      });
    });
    return { port, challenge };
  } catch {
    close();
    return;
  }
}
