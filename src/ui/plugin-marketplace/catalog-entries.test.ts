import assert from "node:assert/strict";
import test from "node:test";

import { createDemoOfficialIntegrationsData } from "@/domain/demo-official-integrations";
import type { AvailablePluginStatus, InstalledPluginStatus } from "@/domain/plugin-management";

import { catalogEntries, filterEntries } from "./catalog-entries";

const { status } = createDemoOfficialIntegrationsData();
const published: AvailablePluginStatus = {
  id: "plugin:sample", label: "Sample", summary: "示例", publisher: "Publisher",
  channel: "community", review: "listed", assetSource: true, version: "1.0.0",
  repository: "test/sample", release: "v1", sha256: "a".repeat(64), capabilities: ["assets.read"],
};
const installed: InstalledPluginStatus = {
  ...published, version: "1.0.0-beta.1", release: "beta", sha256: "b".repeat(64),
  healthy: true, enabled: false, retainedVersions: [], installOrigin: "curated-catalog",
};
const catalog = { repository: status.repository, release: null, plugins: [published] };

test("目录保留已安装身份，更新只取更高的社区发布，官方集成不能被覆盖", () => {
  const official = status.installed[0];
  const entries = catalogEntries({ ...status, installed: [official, installed] }, {
    ...catalog, plugins: [published, { ...published, id: official.id, version: "9.0.0" }],
  });
  assert.equal(entries.length, 2);
  assert.equal(entries[0].plugin, official);
  assert.equal(entries[0].update, undefined);
  assert.equal(entries[1].plugin, installed);
  assert.equal(entries[1].update, published);
  assert.deepEqual(filterEntries(entries, "disabled", ""), [entries[1]]);
  assert.deepEqual(filterEntries(entries, "update", " PUBLISHER "), [entries[1]]);
  for (const version of [null, "1.0.0-beta.1", "0.9.0"]) {
    const sameOrOlder = catalogEntries({ ...status, installed: [installed] }, {
      ...catalog, plugins: [{ ...published, version }],
    });
    assert.equal(sameOrOlder[0].update, undefined);
  }
});

test("卸载后不会把缓存的外部包当作可安装的社区发布", () => {
  const github = { ...published, channel: "github" as const, id: "plugin:github", review: "unreviewed" as const };
  const local = { ...github, channel: "local" as const, id: "plugin:local" };
  const entries = catalogEntries(status, { ...catalog, plugins: [github, local, published] });
  assert.deepEqual(filterEntries(entries, "available", ""), [{ plugin: published }]);
  assert.deepEqual(filterEntries(entries, "external", ""), []);
  assert.deepEqual(filterEntries(entries, "community", "资产读取"), [{ plugin: published }]);
});

test("目录不可用时仍能搜索本机插件，未构建不会误报为已停用", () => {
  const broken = { ...installed, healthy: false, version: "未构建", channel: "bundled" as const };
  const entries = catalogEntries({ ...status, installed: [...status.installed, broken] }, null);
  assert.deepEqual(filterEntries(entries, "unhealthy", "plugin:sample").map(entry => entry.plugin), [broken]);
  assert.equal(filterEntries(entries, "disabled", "").length, 0);
  assert.equal(filterEntries(entries, "enabled", "观察钱包").length, 2);
  assert.equal(filterEntries(entries, "bundled", "行情服务").length, 1);
  assert.equal(filterEntries(entries, "installed", "无匹配").length, 0);
});
