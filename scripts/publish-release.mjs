import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { assertReleaseCommit, gitHubRepository } from "./lib/github-main.mjs";
import { compareVersions, readRelease, releaseNotes } from "./release.mjs";

function run(command, args) {
  return execFileSync(command, args, {
    encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 60_000, maxBuffer: 8 * 1024 * 1024,
  });
}
function json(endpoint, { optional = false, paginate = false } = {}) {
  try {
    return JSON.parse(run("gh", ["api", "--hostname", "github.com", ...(paginate ? ["--paginate", "--slurp"] : []), endpoint]));
  } catch (error) {
    if (optional) {
      try { if (JSON.parse(error.stdout).status === "404") return null; } catch { /* Preserve other failures. */ }
    }
    throw error;
  }
}

try {
  const [tag, option, ...extra] = process.argv.slice(2);
  if (!/^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(tag ?? "") ||
      (option !== undefined && option !== "--check") || extra.length) {
    throw new Error("用法：node scripts/publish-release.mjs <vX.Y.Z> [--check]");
  }
  const repository = gitHubRepository(run("git", ["remote", "get-url", "origin"]).trim());
  const commit = run("git", ["rev-parse", "HEAD"]).trim();
  if (run("git", ["status", "--porcelain", "--untracked-files=all"]).trim()) {
    throw new Error("发布工作副本存在未提交文件，请先整理本次改动。");
  }
  const release = readRelease();
  const notes = releaseNotes(release, tag);
  function verifyTag() {
    const ref = json(`repos/${repository}/git/ref/tags/${tag}`);
    if (ref.object?.type !== "tag") throw new Error("应用发布必须使用附注 Tag。");
    const annotation = json(`repos/${repository}/git/tags/${ref.object.sha}`);
    if (annotation.object?.type !== "commit" || annotation.object.sha !== commit) {
      throw new Error("远端 Tag 与当前固定提交不一致，不能发布或移动 Tag。");
    }
  }
  verifyTag();
  const checks = await assertReleaseCommit({ json }, repository, commit);
  const endpoint = `repos/${repository}/releases/tags/${tag}`;
  const matches = published => published.tag_name === tag && published.name === tag &&
    !published.draft && !published.prerelease && published.body?.trim() === notes.trim();
  const existing = json(endpoint, { optional: true });
  if (existing && !matches(existing)) throw new Error("同名 Release 已存在且内容或状态不一致，请人工核对；不会覆盖。");
  if (!existing) {
    const releases = json(`repos/${repository}/releases?per_page=100`, { paginate: true }).flat();
    const newer = releases.find(item => !item.draft && !item.prerelease &&
      /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(item.tag_name) &&
      compareVersions(item.tag_name.slice(1), release.version) > 0);
    if (newer) throw new Error(`已有更高应用版本 ${newer.tag_name}，停止发布旧版本。`);
  }
  console.log(`发布检查通过：${tag} / ${commit}\n${checks.join("\n")}`);
  if (option !== "--check") {
    if (!existing) {
      const directory = mkdtempSync(path.join(tmpdir(), "kanban-release-"));
      try {
        const file = path.join(directory, "notes.md");
        writeFileSync(file, notes);
        verifyTag();
        run("gh", ["release", "create", tag, "--repo", repository, "--verify-tag", "--target", commit,
          "--title", tag, "--notes-file", file, "--latest"]);
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    }
    const published = json(endpoint);
    if (!matches(published)) throw new Error("Release 发布后核对失败，请检查远端状态，不要重复创建。");
    verifyTag();
    console.log(`${existing ? "Release 已存在且一致" : "Release 已发布"}：${published.html_url}`);
  }
} catch (error) {
  console.error(error.stderr?.trim() || error.message);
  process.exitCode = 1;
}
