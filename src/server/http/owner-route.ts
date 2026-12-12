import { rejectCrossOrigin } from "@/server/auth/request-origin";
import { getServices, type AppServices } from "@/server/composition";

export function withOwner<Args extends unknown[]>(
  handle: (services: AppServices, ...args: Args) => Response | Promise<Response>,
) {
  return async (...args: Args) => {
    const services = getServices();
    if ((await services.auth.currentSession()) === null) {
      return Response.json({ error: "需要所有者身份" }, { status: 401 });
    }
    return handle(services, ...args);
  };
}

export function ownerWrite<Args extends unknown[]>(
  handle: (services: AppServices, request: Request, ...args: Args) => Promise<Response>,
) {
  const authorized = withOwner(handle);
  return async (request: Request, ...args: Args) =>
    rejectCrossOrigin(request) ?? authorized(request, ...args);
}
