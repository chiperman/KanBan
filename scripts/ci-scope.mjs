import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const fullScope = () => ({ app: true, landingOnly: false });
const isDocumentation = file => file === "LICENSE" ||
  (file.endsWith(".md") && (!file.includes("/") || file.startsWith("docs/")));

// The application imports landing/assets/brands. Only standalone files and
// the generator executed by landing:build --check can take the short path.
const landingFiles = new Set([
  "scripts/build-landing-tabs.mjs",
  "landing/index.html", "landing/styles.css", "landing/script.js", "landing/observatory.js",
  "landing/demo.js", "landing/demo-chart.js", "landing/demo-data.js",
  "landing/demo-settings.js", "landing/demo-settings.css",
  "landing/assets/icon.svg", "landing/assets/observatory.svg",
  "landing/assets/ui-sdk-controls.js", "landing/assets/ui-sdk-LICENSE.txt",
  ...["Doto-ROND-wght.woff2", "Geist-Regular.woff2", "Geist-SemiBold.woff2", "GeistMono-Regular.woff2",
    "OFL-Doto.txt", "OFL-Geist.txt", "OFL-GeistMono.txt", "OFL-Newsreader.txt",
  ].map(name => `landing/assets/fonts/${name}`),
  "landing/assets/radix/LICENSE", "landing/assets/radix/colors.css",
]);

export function scopeForFiles(files) {
  if (!files.length) return fullScope();
  let landingOnly = false;
  for (const file of files) {
    if (landingFiles.has(file)) landingOnly = true;
    else if (!isDocumentation(file)) return fullScope();
  }
  return { app: false, landingOnly };
}

/** Only a nonempty, fully classified pull request diff can reduce verification. */
export function ciScope({ root = process.cwd(), environment = process.env } = {}) {
  if (environment.GITHUB_EVENT_NAME !== "pull_request" || !environment.GITHUB_EVENT_PATH) return fullScope();
  try {
    const event = JSON.parse(readFileSync(environment.GITHUB_EVENT_PATH, "utf8"));
    const base = event.pull_request?.base?.sha;
    if (typeof base !== "string" || !/^[a-f0-9]{40}$/.test(base) || /^0+$/.test(base)) return fullScope();
    // Treat moves as deletion + addition so neither side can hide application changes.
    const diff = spawnSync("git", ["diff", "--no-renames", "--name-only", "-z", base, "HEAD", "--"], { cwd: root, encoding: "utf8" });
    if (diff.error || diff.status !== 0 || !diff.stdout.endsWith("\0")) return fullScope();
    return scopeForFiles(diff.stdout.slice(0, -1).split("\0"));
  } catch {
    return fullScope();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const scope = ciScope();
  const output = Object.entries(scope).map(([key, value]) => `${key}=${value}`).join("\n") + "\n";
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, output);
  process.stdout.write(output);
}
