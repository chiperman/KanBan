import { copyFileSync, lstatSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const usage = "用法：pnpm release:check | pnpm release:prepare <X.Y.Z> | pnpm --silent release:notes [vX.Y.Z]";
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function compareVersions(left, right) {
  const a = left.split(".").map(BigInt);
  const b = right.split(".").map(BigInt);
  for (let index = 0; index < a.length; index++) {
    if (a[index] !== b[index]) return a[index] > b[index] ? 1 : -1;
  }
  return 0;
}

export function readRelease() {
  const manifest = readFileSync("package.json", "utf8");
  const { version } = JSON.parse(manifest);
  if (typeof version !== "string" || version !== version.trim() || !versionPattern.test(version)) {
    throw new Error("package.json 的应用版本必须使用 X.Y.Z，数字不能有前导零。");
  }
  const changelog = readFileSync("CHANGELOG.md", "utf8").replace(/\r\n/g, "\n");
  const headings = [...changelog.matchAll(/^## (.+)$/gm)];
  if (!headings.length) throw new Error("CHANGELOG.md 缺少应用版本记录。");

  let unreleased;
  const releases = [];
  headings.forEach((heading, index) => {
    const end = headings[index + 1]?.index ?? changelog.length;
    const section = changelog.slice(heading.index, end).trim();
    if (heading[1] === "[Unreleased]") {
      if (index !== 0) throw new Error("Unreleased 只能出现一次，并放在所有版本之前。");
      unreleased = { section, start: heading.index, end };
      return;
    }
    const match = /^\[([^\]]+)\] - (未发布|历史开发版本|\d{4}-\d{2}-\d{2})$/.exec(heading[1]);
    if (!match || !versionPattern.test(match[1])) {
      throw new Error(`更新日志标题格式错误：${heading[0]}；应为 ## [Unreleased] 或 ## [X.Y.Z] - YYYY-MM-DD，历史章节可标为“历史开发版本”。`);
    }
    const [, entryVersion, date] = match;
    if (date === "未发布") {
      if (releases.length !== 0) throw new Error("只有最新版本可以标为“未发布”。");
    } else if (date === "历史开发版本") {
      if (releases.length === 0) throw new Error("当前应用版本不能标为“历史开发版本”，请使用实际发布日期。");
    } else {
      const timestamp = Date.parse(`${date}T00:00:00Z`);
      if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== date) {
        throw new Error(`${entryVersion} 的发布日期无效：${date}。`);
      }
    }
    if (!/^- \S/m.test(section)) throw new Error(`${entryVersion} 缺少更新条目。`);
    releases.push({ version: entryVersion, date, section });
  });

  if (!releases.length) throw new Error("CHANGELOG.md 缺少应用版本记录。");
  for (let index = 1; index < releases.length; index++) {
    if (compareVersions(releases[index - 1].version, releases[index].version) <= 0) {
      throw new Error("CHANGELOG.md 的版本必须唯一，并按版本号从新到旧排列。");
    }
  }
  if (releases[0].version !== version) {
    throw new Error(`版本不一致：package.json 为 ${version}，更新日志最新版本为 ${releases[0].version}。`);
  }
  return { ...releases[0], unreleased, manifest, changelog };
}

export function releaseNotes(release, tag) {
  if (tag !== undefined && tag !== `v${release.version}`) {
    throw new Error(`Tag ${tag} 与应用版本 v${release.version} 不一致。`);
  }
  if (release.date === "未发布") throw new Error(`v${release.version} 尚未填写发布日期。`);
  if (tag !== undefined && release.unreleased?.section.slice("## [Unreleased]".length).trim()) {
    throw new Error("Unreleased 仍有待发布内容，请选择准备版本的固定提交或重新整理本批版本。");
  }
  return `${release.section}\n`;
}

function writeReleaseFiles(files) {
  const directory = mkdtempSync(path.resolve(".kanban-release-"));
  const replaced = [];
  let keepRecovery = false;
  try {
    for (const [file, content] of files) {
      const stat = lstatSync(file);
      if (!stat.isFile()) throw new Error(`发版准备只接受普通文件：${file}。`);
      copyFileSync(file, path.join(directory, `${file}.original`));
      writeFileSync(path.join(directory, file), content, { mode: stat.mode });
    }
    for (const [file] of files) {
      renameSync(path.join(directory, file), file);
      replaced.push(file);
    }
  } catch (error) {
    const failures = [];
    for (const file of replaced.reverse()) {
      try { renameSync(path.join(directory, `${file}.original`), file); }
      catch { failures.push(file); }
    }
    if (failures.length) {
      keepRecovery = true;
      throw new Error(`发版准备失败：${error.message}；无法恢复 ${failures.join("、")}，原文件保存在 ${directory}。`);
    }
    throw error;
  } finally {
    if (!keepRecovery) rmSync(directory, { recursive: true, force: true });
  }
}

function prepareRelease(version) {
  const release = readRelease();
  if (!versionPattern.test(version ?? "") || version !== version.trim() || compareVersions(version, release.version) <= 0) {
    throw new Error(`新版本必须使用 X.Y.Z，并高于当前版本 ${release.version}。`);
  }
  if (release.date === "未发布") throw new Error("请先完成当前准备中的版本，不要重复升版。");
  if (!release.unreleased || !/^- \S/m.test(release.unreleased.section)) {
    throw new Error("Unreleased 缺少更新条目，请先整理本批实际交付内容。");
  }
  const date = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(new Date());
  const { start, end, section } = release.unreleased;
  const changelog = release.changelog.slice(0, start) + "## [Unreleased]\n\n" +
    section.replace("## [Unreleased]", `## [${version}] - ${date}`) + "\n\n" + release.changelog.slice(end);
  const manifest = JSON.parse(release.manifest);
  manifest.version = version;
  writeReleaseFiles([
    ["package.json", `${JSON.stringify(manifest, null, 2)}\n`],
    ["CHANGELOG.md", changelog],
  ]);
  console.log(`已准备 v${version}（${date}），请核对更新条目和 diff，再提交发布 PR。尚未提交、打 Tag 或发布。`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const [command, value, ...extra] = process.argv.slice(2);
    if (extra.length || (value && !["--notes", "--prepare"].includes(command)) ||
        (command && !["--notes", "--prepare", "--help"].includes(command))) throw new Error(usage);
    if (command === "--help") {
      console.log(`${usage}\ncheck 和 notes 只读；prepare 整理 Unreleased、填写上海日期并同步应用版本，不提交或发布。`);
    } else if (command === "--prepare") {
      prepareRelease(value);
    } else {
      const release = readRelease();
      if (command === "--notes") process.stdout.write(releaseNotes(release, value));
      else console.log(`版本检查通过：${release.version} / v${release.version}，更新日志状态：${release.date}。`);
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
