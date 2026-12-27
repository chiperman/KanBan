import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface, type Interface } from "node:readline";
import { readInstalledManifest } from "@/server/asset-source-plugins/registry";
import { PluginSession } from "@/server/asset-source-plugins/stdio-host";
import { isRecord } from "@/shared/guards";

// This command deliberately has no application bootstrap, database or credential store.
const observe = process.argv[2] === "--observe";
if (process.argv.length !== (observe ? 3 : 2)) throw new Error("用法：pnpm tzzb:preview [--observe]");
const temporary = mkdtempSync(path.join(tmpdir(), "kanban-tzzb-"));
const directory = path.join(temporary, "package");
const abort = new AbortController();
let session: PluginSession | undefined;
let terminal: Interface | undefined;
let finishing = false;
let ending = false;
let checking = false;
const context = {
  signal: AbortSignal.any([abort.signal, AbortSignal.timeout((observe ? 24 * 60 + 33 : 33) * 60_000)]),
  persistCredentials: async () => { throw new Error("预览禁止保存凭证"); },
};

function printReport(report: unknown) {
  if (!isRecord(report) || typeof report.ok !== "boolean" || !Array.isArray(report.lines) ||
      !report.lines.every(line => typeof line === "string" && !/[\u0000-\u001f\u007f]/u.test(line))) throw new Error();
  console.log(report.lines.join("\n"));
  return report.ok;
}

async function command(input: string) {
  if (ending || !session) return;
  const method = input.trim();
  if (method !== "check" && method !== "end") { console.log("输入 check 复查，输入 end 结束并撤销。"); return; }
  if (method === "end") ending = true;
  else if (checking) { console.log("正在核对，未发起重复请求。"); return; }
  checking = true;
  try {
    const result = await session.invoke("extension.call", { method, input: null }, context, 150_000);
    if (method === "check") {
      printReport(result);
      console.log("本轮核对结束，等待下一次复查。");
    }
  } catch { console.error("本轮指令未完成。"); }
  finally { checking = false; }
}

function cancel() {
  // Stopping the worker after the OAuth callback could interrupt revocation.
  if (terminal) void command("end");
  else if (finishing) console.log("正在完成核对，请稍候。");
  else abort.abort();
}
process.on("SIGINT", cancel);
process.on("SIGTERM", cancel);

try {
  execFileSync(process.execPath, [
    path.resolve("scripts/build-source-plugin.mjs"), path.resolve("plugins/tzzb"), directory,
  ], { stdio: "ignore" });
  const manifest = readInstalledManifest(directory);
  if (manifest.id !== "plugin:tzzb" || manifest.capabilities.length !== 1 ||
      manifest.capabilities[0] !== "extension.call" || manifest.configuration?.length) throw new Error();
  session = new PluginSession({ directory, manifest, available: () => true });
  const report = await session.invoke("extension.call", { method: observe ? "observe" : "preview", input: null }, context, 60_000, event => {
    if (!isRecord(event)) throw new Error();
    if (event.phase === "finishing") { finishing = true; return; }
    if (observe && event.phase === "observing" && !terminal) {
      printReport(event.result);
      console.log("开发端口已释放。输入 check 复查，输入 end 结束并撤销。");
      terminal = createInterface({ input: process.stdin, terminal: false });
      terminal.on("line", line => void command(line));
      terminal.on("close", cancel);
      return;
    }
    if (typeof event.url !== "string" || !/^http:\/\/127\.0\.0\.1:\d{1,5}\/$/.test(event.url)) throw new Error();
    console.log("请在本机浏览器打开 " + event.url + "（单次有效，30 分钟内确认）");
  });
  if (!printReport(report)) process.exitCode = 1;
} catch {
  console.error(abort.signal.aborted ? "已取消预览。" : "本次预览未完成，请检查插件构建和运行环境。");
  if (finishing) console.error("请在同花顺「已授权应用」检查并撤回 " + (observe ? "KanBan TZZB Sync Check" : "KanBan TZZB Preview") + "。");
  process.exitCode = 1;
} finally {
  ending = true;
  terminal?.close();
  session?.close();
  process.off("SIGINT", cancel);
  process.off("SIGTERM", cancel);
  rmSync(temporary, { recursive: true, force: true });
}
