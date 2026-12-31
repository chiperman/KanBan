import ts from "typescript";
import { buildSync } from "esbuild";
import path from "node:path";
import { mkdirSync, readFileSync, writeFileSync, existsSync, copyFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Emit the complete runtime import graph. Built packages need only Node, never this repository or node_modules.
const workspace = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const workspaceReal = realpathSync(workspace);
const pluginsRootReal = realpathSync(path.join(workspace, "plugins"));

export function buildSourcePlugin(source, destination, transpiled = new Map()) {
  if (existsSync(destination)) throw new Error("输出目录已存在，请指定新的目录");
  const sourceReal = realpathSync(source);
  if (sourceReal !== source || !(sourceReal === pluginsRootReal || sourceReal.startsWith(pluginsRootReal + path.sep))) {
    throw new Error("官方集成源码必须位于 plugins/ 且不能通过符号链接引入");
  }
  if (destination === source || destination.startsWith(source + path.sep)) throw new Error("输出目录不能位于集成源码目录内");
  const manifest = JSON.parse(readFileSync(path.join(source, "manifest.json"), "utf8"));
  mkdirSync(destination, { recursive: true });
  writeFileSync(path.join(destination, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  const visited = new Set();
  // The only npm runtime dependency allowed here is the official client for this
  // integration. Bundle it separately, preserving the local import checks below.
  function bundleMcpClient() {
    const outfile = path.join(destination, "mcp-client.mjs");
    if (!existsSync(outfile)) {
      buildSync({
        absWorkingDir: workspace, platform: "node", target: "node24", format: "esm",
        stdin: {
          resolveDir: workspace,
          contents: 'export { Client, StreamableHTTPClientTransport, discoverAuthorizationServerMetadata, ' +
            'prepareAuthorizationCodeRequest, refreshAuthorization, registerClient, RegistrationRejectedError, startAuthorization } from "@modelcontextprotocol/client";',
        },
        bundle: true, outfile, legalComments: "linked",
      });
      copyFileSync(
        path.join(workspace, "node_modules/@modelcontextprotocol/client/LICENSE"),
        path.join(destination, "mcp-client.LICENSE.txt"),
      );
    }
    return outfile;
  }
  function emit(file) {
    if (visited.has(file)) return;
    visited.add(file);
    const absolute = path.resolve(file);
    const realFile = realpathSync(absolute);
    if (realFile !== absolute || !realFile.startsWith(workspaceReal + path.sep)) throw new Error("构建依赖不能使用越界或符号链接文件");
    if (realFile.startsWith(path.join(workspaceReal, "src", "server") + path.sep)) {
      throw new Error(`插件运行时不得依赖核心服务：${path.relative(workspace, file)}`);
    }
    const target = path.join(destination, path.relative(workspace, realFile)).replace(/\.ts$/, ".mjs");
    mkdirSync(path.dirname(target), { recursive: true });
    if (realFile.endsWith(".json")) { copyFileSync(realFile, target); return; }
    // Share only the compiler output. Every package still traverses and emits its own dependencies.
    let output = transpiled.get(realFile);
    if (output === undefined) {
      output = ts.transpileModule(readFileSync(realFile, "utf8"), {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
      }).outputText;
      transpiled.set(realFile, output);
    }
    output = output.replace(/(from\s+|import\s*)(["'])([^"']+)\2(\s+with\s*\{[^}]*\})?/g, (match, prefix, quote, specifier, attributes) => {
      if (specifier.startsWith("node:")) return match;
      if (manifest.id === "plugin:tzzb" && specifier === "@modelcontextprotocol/client") {
        const relative = path.relative(path.dirname(target), bundleMcpClient()).split(path.sep).join("/");
        return prefix + quote + "./" + relative + quote;
      }
      if (!(specifier.startsWith("@/") || specifier.startsWith("."))) throw new Error(`插件存在未打包依赖：${specifier}`);
      let dependency = specifier.startsWith("@/") ? path.join(workspace, "src", specifier.slice(2)) : path.resolve(path.dirname(realFile), specifier);
      if (!path.extname(dependency)) dependency += ".ts";
      emit(dependency);
      let relative = path.relative(path.dirname(realFile), dependency).replace(/\.ts$/, ".mjs").split(path.sep).join("/");
      if (!relative.startsWith(".")) relative = "./" + relative;
      const importAttributes = attributes ?? (dependency.endsWith(".json") ? ' with { type: "json" }' : "");
      return `${prefix}${quote}${relative}${quote}${importAttributes}`;
    });
    writeFileSync(target, output);
  }
  emit(path.join(workspace, manifest.entry.replace(/\.mjs$/, ".ts")));
  console.log(`插件已构建：${destination}（${visited.size} 个独立文件）`);
}

if (import.meta.main) {
  if (process.argv.length > 4 || process.argv.slice(2).some(arg => arg.startsWith("--"))) throw new Error("未知构建参数");
  const source = path.resolve(process.argv[2] || path.join(workspace, "plugins/binance"));
  const destination = path.resolve(process.argv[3] || path.join(workspace, "dist/plugins/binance"));
  buildSourcePlugin(source, destination);
}
