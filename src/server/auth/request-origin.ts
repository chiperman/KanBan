const loopbackHosts = ["localhost", "127.0.0.1", "[::1]"];

export function configuredPublicOrigin(): URL | null {
  const configured = process.env.PAD_PUBLIC_ORIGIN?.trim();
  if (!configured) return null;

  const origin = new URL(configured);
  if (origin.origin !== configured || origin.username || origin.password) {
    throw new Error("PAD_PUBLIC_ORIGIN 必须是纯 origin");
  }
  if (origin.protocol === "https:" || (origin.protocol === "http:" && loopbackHosts.includes(origin.hostname))) {
    return origin;
  }
  throw new Error("非本机部署必须使用 HTTPS PAD_PUBLIC_ORIGIN");
}

function isLocalHttpOrigin(origin: string): boolean {
  const port = process.env.PORT || "3000";
  const suffix = port === "80" ? "" : ":" + port;
  return loopbackHosts.some((hostname) => origin === "http://" + hostname + suffix);
}

/** 代理后的 Request URL 可能指向监听地址。公开入口用部署配置判断传输。 */
export function requestOrigin(request: Request): URL {
  const configured = configuredPublicOrigin();
  if (!configured) return new URL(request.url);

  const origin = request.headers.get("origin");
  return origin && isLocalHttpOrigin(origin) ? new URL(origin) : configured;
}

/** 写请求先核对浏览器来源；会话 Cookie 不区分同站点的不同端口。 */
export function rejectCrossOrigin(request: Request): Response | null {
  const origin = request.headers.get("origin");
  if (request.headers.get("sec-fetch-site") === "cross-site" || (origin && origin !== requestOrigin(request).origin)) {
    return Response.json({ error: "请求来源不匹配" }, { status: 403 });
  }
  return null;
}
