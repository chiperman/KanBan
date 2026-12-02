import path from "node:path";
import { PluginDistribution } from "@/server/asset-source-plugins/distribution";

try { process.loadEnvFile(path.join(process.cwd(), ".env.local")); }
catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }

const [command] = process.argv.slice(2);
const root = path.resolve(process.env.KANBAN_BUNDLED_PLUGIN_DIR?.trim() || "dist/plugins/packages");
const service = new PluginDistribution(root);

if (command === "list" || command === "available") {
  for (const plugin of service.status().installed) {
    console.log(`${plugin.id} v${plugin.version} · ${plugin.label} · 官方内置`);
  }
  process.exit(0);
}

console.error("用法：pnpm plugin <list|available>。此命令只列出官方集成。");
console.error("要安装或管理第三方插件，请打开 KanBan 设置中的插件市场。");
process.exitCode = 1;
