import { isPluginService } from "@/domain/plugin-services";
import { ServiceConfigurationError } from "@/server/plugin-service-configuration";
import { ownerWrite, withOwner } from "@/server/http/owner-route";
import { isRecord } from "@/shared/guards";

export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };

export const GET = withOwner(async services => {
  try {
    return Response.json(await services.externalServices.status(), { headers });
  } catch {
    return Response.json({ error: "无法读取插件配置状态" }, { status: 500, headers });
  }
});

export const PUT = ownerWrite(async (services, request) => {
  const body: unknown = await request.json().catch(() => null);
  if (!isRecord(body) || Object.keys(body).length !== 2 ||
    !isPluginService(body.service) || typeof body.value !== "string") {
    return Response.json({ error: "请指定一个插件配置项和新值。" }, { status: 400, headers });
  }
  const { service, value } = body;
  try {
    const status = await services.externalServices.verifyAndSaveService({ service, value });
    return Response.json({ service, status }, { headers });
  } catch (error) {
    if (ServiceConfigurationError.is(error)) {
      return Response.json({ error: error.message }, { status: 400, headers });
    }
    return Response.json({ error: "未能确认插件配置是否保存，请重新核对状态。" }, { status: 500, headers });
  }
});
