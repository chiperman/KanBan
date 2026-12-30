import assert from "node:assert/strict";
import test from "node:test";

import { portfolioReturn } from "./portfolio-navigation";
import { COMMAND_SHORTCUTS, externalServicesHref, revisitAnchoredSettings, SETTINGS_SECTIONS, settingsHref, settingsView } from "./workbench-navigation";

test("四项分类按界面顺序使用原路由，缺省或无效分类回到通用偏好", () => {
  assert.deepEqual(SETTINGS_SECTIONS.map(({ label, href }) => [label, href]), [
    ["通用", "/settings"],
    ["安全", "/settings?view=security"],
    ["插件市场", "/settings?view=plugins"],
    ["数据与维护", "/settings?view=data"],
  ]);
  for (const section of SETTINGS_SECTIONS) {
    const view = new URL(section.href, "http://localhost").searchParams.get("view");
    assert.equal(settingsView(view), section.view);
  }
  for (const input of [undefined, "sync", ["plugins", "data"]]) {
    assert.equal(settingsView(input), "preferences");
  }
});

test("行情服务只指向插件页，原返回目标中的参数和锚点保留在 from 内", () => {
  const shortcuts = COMMAND_SHORTCUTS.filter(item => item.href.endsWith("#external-services"));
  assert.equal(shortcuts.length, 1);
  assert.equal(shortcuts[0].href, "/settings?view=plugins#external-services");
  const from = "/assets?source=a%2Fb&picker=open#summary";
  for (const href of [...SETTINGS_SECTIONS.map(item => item.href), externalServicesHref]) {
    const target = new URL(settingsHref(href, portfolioReturn(from, "/")), "http://localhost");
    assert.equal(target.searchParams.get("from"), from);
    assert.equal(target.hash, href === externalServicesHref ? "#external-services" : "");
    assert.equal(settingsHref(href, portfolioReturn("//unsafe.example", "/")), href);
  }
});

test("账户核对返回目标和数据与维护快捷入口保留原锚点", () => {
  const back = "/settings?view=data#source-checks-title";
  assert.equal(portfolioReturn(back, "/"), back);
  const targets = COMMAND_SHORTCUTS.map(item => String(item.href));
  for (const anchor of ["collection-settlement-title", "data-checks-title", "history-coverage", "business-data-backup-title"]) {
    assert.ok(targets.includes("/settings?view=data#" + anchor));
  }
});

test("只在重访带锚点的初始设置路由时避免复用旧锚点", () => {
  const entry = "http://localhost/settings?view=data&from=%2Fassets#external-services";
  assert.equal(revisitAnchoredSettings("/settings?view=data&from=%2Fassets", entry), true);
  assert.equal(revisitAnchoredSettings("/settings?view=data&from=%2Fassets#history-coverage", entry), true);
  assert.equal(revisitAnchoredSettings("/settings?view=plugins&from=%2Fassets", entry), false);
  assert.equal(revisitAnchoredSettings("/settings?view=data", entry), false);
  assert.equal(revisitAnchoredSettings("/settings?view=data", "http://localhost/settings?view=data"), false);
  assert.equal(revisitAnchoredSettings("/assets", "http://localhost/assets#details"), false);
});
