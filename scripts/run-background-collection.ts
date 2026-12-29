export {};
try {
  const { createProductionServices } = await import("../src/server/production");
  const services=createProductionServices();
  await services.backgroundCollection.run();
  try {
    const { checkBulletins }=await import("../src/server/assistant/bulletins");
    await checkBulletins(services);
  } catch {
    process.stderr.write("本次未能检查资产助手提醒。采集结果已保留。\n");
  }
} catch {
  process.stderr.write("后台采集失败，请检查设置中的来源状态。\n");
  process.exitCode = 1;
}
