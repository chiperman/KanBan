import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const root = path.resolve(process.cwd());
const landingOnly = process.argv[2] === "--landing-only";
const evidence = { status: "running", commit: process.env.GITHUB_SHA || null, startedAt: new Date().toISOString(), steps: [] };
function saveEvidence() {
  if (!process.env.KANBAN_CI_HOME) return;
  mkdirSync(process.env.KANBAN_CI_HOME, { recursive: true });
  writeFileSync(path.join(process.env.KANBAN_CI_HOME, "verification.json"), JSON.stringify(evidence, null, 2) + "\n");
}
const dataDirectory = mkdtempSync(path.join(tmpdir(), "kanban-ci-data-"));
const baseEnvironment = {
  ...process.env,
  CI: "1",
  NEXT_TELEMETRY_DISABLED: "1",
  KANBAN_DATA_DIR: dataDirectory,
  PAD_SECRET_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
};
const testEnvironment = { ...baseEnvironment, APP_ENV: "test", NODE_ENV: "test" };
const buildEnvironment = { ...baseEnvironment, APP_ENV: "production", NODE_ENV: "production", PAD_PUBLIC_ORIGIN: "http://localhost:3000" };

function run(args, env) {
  const command = ["pnpm", ...args].join(" ");
  console.log(`[CI] 开始 ${command}`);
  const started = performance.now();
  const result = spawnSync("pnpm", args, { cwd: root, env, stdio: "inherit" });
  const durationMs = Math.round(performance.now() - started);
  const passed = !result.error && result.status === 0;
  evidence.steps.push({
    command, durationMs, status: passed ? "passed" : "failed", exitCode: result.status, signal: result.signal,
  });
  if (!passed) {
    process.exitCode = result.status || 1;
    const reason = result.signal ?? result.error?.message ?? `退出码 ${result.status}`;
    throw new Error(`[CI] 失败 ${command} · ${durationMs} ms（${reason}）`);
  }
  console.log(`[CI] 通过 ${command} · ${durationMs} ms`);
  saveEvidence();
}

const started = performance.now();
try {
  run(["install", "--frozen-lockfile"], process.env);
  run(["landing:build", "--check"], testEnvironment);
  if (!landingOnly) {
    run(["exec", "next", "typegen"], buildEnvironment);
    run(["typecheck"], testEnvironment);
    run(["design:lint"], testEnvironment);
    run(process.argv[2] === "--pull-request" ? ["test:unit", "--except-longbridge-cli"] : ["test:unit"], testEnvironment);
    run(["build"], buildEnvironment);
    run(["plugins:verify", "--built"], testEnvironment);
  }
  evidence.status = "passed";
} catch (error) {
  evidence.status = "failed";
  process.exitCode ||= 1;
  console.error(error.message);
} finally {
  evidence.completedAt = new Date().toISOString();
  evidence.durationMs = Math.round(performance.now() - started);
  console.log(`[CI] ${landingOnly ? "介绍页" : "全量"}验证${evidence.status === "passed" ? "通过" : "失败"} · 总耗时 ${evidence.durationMs} ms`);
  try {
    saveEvidence();
  } finally {
    rmSync(dataDirectory, { recursive: true, force: true });
  }
}

const signal = evidence.steps.at(-1)?.signal;
if (signal) process.kill(process.pid, signal);
