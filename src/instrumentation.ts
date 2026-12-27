export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NODE_ENV === "development" &&
    process.env.PORT === "3000" && process.env.APP_ENV !== "test") {
    const { localTzzbSync } = await import("./server/asset-source-plugins/tzzb-sync");
    await localTzzbSync().ready;
  }
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.APP_ENV === "test") {
    const { initializeTestServices } = await import("./server/testing/composition");
    initializeTestServices();
  }
}
