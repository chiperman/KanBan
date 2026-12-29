import { existsSync } from "node:fs";
import path from "node:path";
import { longbridgePluginClient } from "@/server/asset-source-plugins/longbridge-client";
import { bundledPluginPackageLoader } from "@/server/asset-source-plugins/registry";
import { LongbridgeDailyAssets } from "@/server/asset-sources/longbridge-daily-assets";
import { SystemClock } from "@/server/clock";
import { SqliteDashboardDatabase } from "@/server/persistence/sqlite-database";
import { isCalendarDay } from "@/shared/guards";

const dir = process.env.KANBAN_DATA_DIR ?? "";
const file = path.join(dir, "dashboard.sqlite");
const [action, fromDay, ...extra] = process.argv.slice(2);
if (!path.isAbsolute(dir) || !existsSync(file) || extra.length ||
    !(action === "enable" ? isCalendarDay(fromDay) : ["run", "disable", "status"].includes(action) && !fromDay)) {
  throw new Error("请指定已存在的 KANBAN_DATA_DIR 绝对路径，使用 enable YYYY-MM-DD、run、disable 或 status");
}
const db = new SqliteDashboardDatabase(file);
const packages = bundledPluginPackageLoader(path.resolve("dist/plugins/packages"));
const plugin = longbridgePluginClient(() => packages().find(p => p.manifest.id === "longbridge"), db);
try {
  const sources = (await db.listSourceConnections()).filter(s => s.kind === "longbridge");
  if (sources.length !== 1) throw new Error("需要唯一长桥来源，未更改配置");
  const [{ id }] = sources;
  if (action === "enable") {
    const cli = await plugin.client.checkCli(id);
    if (!cli.authorized || !cli.matches) throw new Error("当前 CLI 与来源的账户身份无法核对");
    db.configureLongbridgeMarketClose(id, fromDay, true);
  }
  if (action === "disable") db.configureLongbridgeMarketClose(id, "", false);
  if (action === "run") {
    await new LongbridgeDailyAssets(db, dir, new SystemClock(), plugin.client.readDailyAsset).run();
  }
  const history = (await db.listImportedSourceHistoryObservations()).filter(r => r.sourceId === id && r.marketClose);
  const dates = history.filter(r => r.marketClose === "official").map(r => r.day);
  const due = await db.listLongbridgeDailyAssets(new Date().toISOString());
  console.log(JSON.stringify({ enabled: db.longbridgeMarketCloseEnabled(id), confirmed: dates.length, first: dates[0], last: dates.at(-1),
    pending: history.filter(r => !r.complete).map(r => r.day), nextBatch: due[0]?.days ?? [] }));
} finally {
  plugin.close();
  db.close();
}
