import { ownerWrite } from "@/server/http/owner-route";
import { startLongbridgeOAuth } from "../start-authorization";

export const dynamic = "force-dynamic";

export const POST = ownerWrite((services, request) => startLongbridgeOAuth(services, request));
