export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { localTzzbSite } = await import("./server/asset-source-plugins/tzzb-access");
    if (localTzzbSite()) {
      const { localTzzbSync } = await import("./server/asset-source-plugins/tzzb-sync");
      await localTzzbSync().ready;
    }
  }
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.APP_ENV === "test") {
    const { initializeTestServices } = await import("./server/testing/composition");
    initializeTestServices();
  }
}
