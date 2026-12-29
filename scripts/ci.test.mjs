import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ciScope, scopeForFiles } from "./ci-scope.mjs";

const full = { app: true, landingOnly: false };
const landing = { app: false, landingOnly: true };
const generator = "scripts/build-landing-tabs.mjs";

test("文档跳过应用，介绍页生成器单独或随官网资源变更仍检查产物", () => {
  assert.deepEqual(scopeForFiles(["LICENSE", "CHANGELOG.md", "docs/operations/plugin-development.md"]),
    { app: false, landingOnly: false });
  assert.deepEqual(scopeForFiles(["landing/index.html"]), landing);
  assert.deepEqual(scopeForFiles([generator]), landing);
  const files = [
    generator, "landing/assets/ui-sdk-controls.js", "landing/assets/radix/colors.css",
    "landing/assets/fonts/Doto-ROND-wght.woff2", "docs/ui.md",
  ];
  assert.deepEqual(scopeForFiles(files), landing);
  assert.deepEqual(scopeForFiles([...files, ".github/workflows/pages.yml"]), full);
});

test("空差异、共享资源、依赖、未知路径和混合改动都走全量", () => {
  assert.deepEqual(scopeForFiles([]), full);
  for (const file of [
    "landing/assets/brands/bit.png", "landing/unknown.js", "docs/new.ts", "unknown",
    "scripts/build-landing-other.mjs", "scripts/ci-verify.mjs", "src/app/page.tsx",
    "package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml", ".github/workflows/ci.yml",
  ]) {
    assert.deepEqual(scopeForFiles([generator, file]), full, file);
  }
});

function temporaryRoot(t) {
  const root = mkdtempSync(path.join(tmpdir(), "kanban-ci-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test("main、手动触发、事件异常和 Git 失败保守全量", t => {
  const root = temporaryRoot(t);
  const file = path.join(root, "event.json");
  const scope = name => ciScope({ root, environment: { GITHUB_EVENT_NAME: name, GITHUB_EVENT_PATH: file } });
  assert.deepEqual(scope("pull_request"), full);
  writeFileSync(file, "{");
  assert.deepEqual(scope("pull_request"), full);
  for (const sha of ["", "0".repeat(40), "a".repeat(40)]) {
    writeFileSync(file, JSON.stringify({ pull_request: { base: { sha } } }));
    for (const event of ["push", "workflow_dispatch", "pull_request"]) assert.deepEqual(scope(event), full);
  }
});

function verify(t, args = [], failAt = "") {
  const root = temporaryRoot(t);
  writeFileSync(path.join(root, "pnpm"), `#!/bin/sh
if [ "$1" = "$FAIL_AT" ]; then exit 37; fi
`, { mode: 0o755 });
  const result = spawnSync(process.execPath, [path.resolve("scripts/ci-verify.mjs"), ...args], {
    cwd: root, encoding: "utf8",
    env: { ...process.env, PATH: root + path.delimiter + process.env.PATH, KANBAN_CI_HOME: root, FAIL_AT: failAt },
  });
  const evidence = JSON.parse(readFileSync(path.join(root, "verification.json"), "utf8"));
  const log = result.stdout + result.stderr;
  for (const step of evidence.steps) {
    const status = step.status === "passed" ? "通过" : "失败";
    assert.ok(log.includes(`[CI] ${status} ${step.command} · ${step.durationMs} ms`), log);
  }
  assert.ok(log.includes(`总耗时 ${evidence.durationMs} ms`), log);
  return { result, evidence, commands: evidence.steps.map(step => step.command) };
}

const checks = [
  "pnpm install --frozen-lockfile", "pnpm landing:build --check", "pnpm exec next typegen",
  "pnpm typecheck", "pnpm design:lint", "pnpm test:unit", "pnpm build", "pnpm plugins:verify --built",
];

test("全量和介绍页共享安装、产物核对及逐阶段计时", t => {
  for (const args of [[], ["--landing-only"]]) {
    const { result, evidence, commands } = verify(t, args);
    assert.equal(result.status, 0);
    assert.equal(evidence.status, "passed");
    assert.deepEqual(commands, args.length ? checks.slice(0, 2) : checks);
  }
});

test("失败阶段仍计时，保留退出码并立即停止后续命令", t => {
  for (const [args, failAt, count] of [[[], "install", 1], [["--landing-only"], "landing:build", 2], [[], "test:unit", 6]]) {
    const { result, evidence, commands } = verify(t, args, failAt);
    assert.equal(result.status, 37);
    assert.equal(evidence.status, "failed");
    assert.equal(evidence.steps.at(-1).exitCode, 37);
    assert.deepEqual(commands, checks.slice(0, count));
  }
});
