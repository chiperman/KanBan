import { enableCompileCache } from "node:module";

// 每分钟启动独立进程，只复用模块编译结果，服务和数据仍按本轮重新加载。
enableCompileCache();
try {
  const { createProductionServices } = await import("../src/server/production");
  const services = createProductionServices();
  await services.backgroundCollection.run();
  try {
    services.assistant.updateReports();
  } catch {
    process.stderr.write("本轮投资简报更新失败，下轮采集后将重试。\n");
  }
} catch {
  process.stderr.write("后台采集失败，请检查设置中的来源状态。\n");
  process.exitCode = 1;
}
