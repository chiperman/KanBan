import type { PluginManagementAction } from "@/domain/plugin-management";
import { getServices } from "@/server/composition";
import { rejectCrossOrigin } from "@/server/auth/request-origin";
import { pluginManagementFailure } from "@/server/asset-source-plugins/http-response";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const services = getServices();
  if ((await services.auth.currentSession()) === null) return Response.json({ error: "需要所有者身份" }, { status: 401 });
  if (!services.pluginManagement) return Response.json({ error: "当前运行环境不支持插件管理" }, { status: 503 });
  try {
    const params = new URL(request.url).searchParams;
    return Response.json(params.get("catalog") === "1"
      ? await services.pluginManagement.available(params.get("refresh") === "1")
      : services.pluginManagement.status());
  } catch (error) {
    return pluginManagementFailure(error, "无法读取插件信息，请重试");
  }
}

export async function POST(request: Request) {
  const originError = rejectCrossOrigin(request);
  if (originError) return originError;
  const services = getServices();
  if ((await services.auth.currentSession()) === null) return Response.json({ error: "需要所有者身份" }, { status: 401 });
  if (!services.pluginManagement) return Response.json({ error: "当前运行环境不支持插件管理" }, { status: 503 });
  const body = await request.json().catch(() => null) as {
    action?: unknown;
    id?: unknown;
    version?: unknown;
    release?: unknown;
    repository?: unknown;
    sha256?: unknown;
  } | null;
  const actions: PluginManagementAction[] = ["install", "update", "enable", "disable", "uninstall", "rollback"];
  if (
    !body ||
    typeof body.action !== "string" ||
    !actions.includes(body.action as PluginManagementAction) ||
    typeof body.id !== "string" ||
    body.id.length > 128 ||
    (body.version !== undefined && typeof body.version !== "string")
  ) return Response.json({ error: "插件操作无效" }, { status: 400 });
  if (
    (body.release !== undefined && (typeof body.release !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/.test(body.release))) ||
    (body.repository !== undefined && (typeof body.repository !== "string" || !/^[a-zA-Z0-9][\w.-]*\/[a-zA-Z0-9][\w.-]*$/.test(body.repository))) ||
    (body.sha256 !== undefined && (typeof body.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(body.sha256)))
  ) return Response.json({ error: "插件发布来源无效" }, { status: 400 });
  try {
    return Response.json(await services.pluginManagement.change(
      body.action as PluginManagementAction,
      body.id,
      body.version as string | undefined,
      body.release as string | undefined,
      {
        repository: body.repository as string | undefined,
        sha256: body.sha256 as string | undefined,
      },
    ));
  } catch (error) {
    return pluginManagementFailure(error, "无法确认插件操作结果，请核对当前插件状态");
  }
}
