import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { ownerWrite } from "@/server/http/owner-route";
import {
  InvalidManualAssetRecordError,
  parseCreateManualAssetSourceInput,
} from "@/domain/manual-asset-records";

export const dynamic = "force-dynamic";

export const POST = ownerWrite(async (services, request) => {
  try {
    const input = parseCreateManualAssetSourceInput(
      await request.json().catch(() => null), shanghaiDay(services.clock.now()),
    );
    await services.manualAssetRecords.create(input);
  } catch (error) {
    return Response.json(
      {
        error: error instanceof Error ? error.message : "手工资产记录保存失败",
      },
      {
        status: error instanceof InvalidManualAssetRecordError ? 400 : 500,
      },
    );
  }
  return Response.json({ ok: true });
});
