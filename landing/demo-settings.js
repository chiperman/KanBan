"use strict";

// The preview only mutates local example state. No account, file or credential APIs.
function createDemoSettings(preview, { sources, redraw, goHome }) {
  const $ = selector => document.querySelector(selector);
  const workspace = $(".preview-workspace");
  const settings = $("#demo-settings");
  const menu = $("#settings-menu");
  const sections = $("#settings-tabs");
  const result = $("#settings-result");
  const trigger = $("#settings-trigger");
  const tip = $("#preview-tip");
  let priorTip;
  function open(section = "preferences") {
    if (settings.hidden) priorTip = tip.textContent;
    workspace.hidden = true;
    settings.hidden = false;
    preview.dataset.settings = "open";
    trigger.setAttribute("aria-current", "page");
    tip.textContent = "偏好仅在本次演示中生效";
    sections.api.select(section);
    $("#settings-title").focus({ preventScroll: true });
  }
  function close() {
    if (settings.hidden) return;
    settings.hidden = true;
    workspace.hidden = false;
    delete preview.dataset.settings;
    trigger.removeAttribute("aria-current");
    tip.textContent = priorTip;
    result.textContent = "";
  }
  $("#open-settings").onclick = () => { menu.api.close(); open(); };
  $("#return-overview").onclick = () => {
    menu.api.close();
    goHome();
    preview.scrollIntoView({ block: "start" });
  };
  sections.addEventListener("valuechange", () => { result.textContent = ""; });
  $(".preview-tabs").addEventListener("click", event => {
    if (event.target.closest("button")) close();
  });

  const theme = $("#appearance");
  const system = matchMedia("(prefers-color-scheme: light)");
  const themeButton = $("#preview-theme");
  function applyTheme(choice) {
    const light = choice === "light" || (choice === "system" && system.matches);
    for (const surface of document.querySelectorAll(".product-preview, .demo-range-dialog, .preview-menu, .demo-hint, .demo-currency-options, .change-insight")) {
      surface.classList.toggle("light", light);
    }
    const action = light ? "切换为深色" : "切换为浅色";
    themeButton.setAttribute("aria-label", action);
    themeButton.closest("ui-tooltip-trigger").payload = action;
    themeButton.querySelector("use").setAttribute("href", light ? "#i-moon" : "#i-sun");
  }
  theme.addEventListener("valuechange", ({ detail }) => applyTheme(detail.value));
  system.addEventListener("change", () => applyTheme(theme.value));
  themeButton.onclick = () => {
    theme.value = preview.classList.contains("light") ? "dark" : "light";
    applyTheme(theme.value);
  };
  $("#profit-colors").addEventListener("valuechange", ({ detail }) => {
    preview.dataset.gains = detail.value;
  });
  const sample = $("#sample-trend");
  const [fill, line] = sample.querySelectorAll("path");
  $("#sample-dots").innerHTML = Array.from({ length: 13 }, (_, i) =>
    `<circle cx="4" cy="${4 + i * 8}" r="1" fill="currentColor" opacity="${0.5 * (1 - i / 13) ** 1.5}"/>`).join("");
  function updateLine(value) {
    const path = value === "linear"
      ? "M4 78 L48 64 L92 60 L136 44 L184 42 L236 20 L316 12"
      : "M4 78 C24 78 28 64 48 64 S76 72 92 60 S116 40 136 44 S164 60 184 42 S214 32 236 20 S280 28 316 12";
    line.setAttribute("d", path);
    fill.setAttribute("d", path + " L316 104 H4 Z");
  }
  updateLine($("#trend-line").value);
  $("#trend-line").addEventListener("valuechange", ({ detail }) => { updateLine(detail.value); queueMicrotask(redraw); });
  $("#trend-dots").addEventListener("checkedchange", ({ detail }) => {
    fill.style.opacity = detail.value ? 1 : 0;
    preview.classList.toggle("no-trend-dots", !detail.value);
  });

  const dialog = $("#settings-dialog");
  function confirmExample(title, description, action, apply, rows = []) {
    dialog.querySelector("ui-dialog-title").textContent = title;
    dialog.querySelector("ui-dialog-description").textContent = description;
    $("#settings-example").replaceChildren(...rows.map(([label, value]) => {
      const row = document.createElement("div");
      row.className = "setting-row";
      const detail = document.createElement("small");
      detail.textContent = value;
      row.append(label, detail);
      return row;
    }));
    const confirm = $("#settings-confirm");
    confirm.textContent = action;
    confirm.onclick = () => {
      dialog.api.close();
      apply();
    };
    dialog.api.open();
  }
  const remove = $("#remove-key");
  const bind = $("#bind-key");
  remove.onclick = () => confirmExample("移除 Passkey", "移除后只能用 TOTP 登录。此操作只影响演示账户。", "确认移除", () => {
    remove.hidden = true;
    bind.textContent = "绑定";
    $("#passkey-state").textContent = "未绑定";
    bind.focus();
  });
  bind.onclick = () => confirmExample(bind.textContent + " Passkey", "演示不调用设备验证，也不会创建真实的 Passkey。", "模拟绑定", () => {
    remove.hidden = false;
    bind.textContent = "重新绑定";
    $("#passkey-state").textContent = "已绑定 · 2026-10-31 13:00";
  });
  $("#update-totp").onclick = () => confirmExample("配置 TOTP 登录", "实际配置时需使用验证器确认新密钥。演示不读取或更换真实密钥。", "模拟更新", () => {
    $("#totp-state").textContent = "已配置 · 刚刚更新";
  });
  $("#source-health").textContent = sources.filter(source => source.plugin).length + " 个账户同步正常。";
  $("#show-history").onclick = () => confirmExample("历史记录", "最近 30 天 · 日初基准", "完成", () => {},
    sources.map(({ name }) => [name, "30 / 30 天"]));
  $("#export-example").onclick = () => {
    $("#backup-state").textContent = "上次备份 10-31 13:00";
    result.textContent = "演示备份已生成，未写入本机文件。";
  };
  $("#restore-example").onclick = () => {
    const backup = $("#backup-state").textContent.replace("上次备份 ", "");
    confirmExample("恢复备份", "恢复会替换当前业务数据。备份不含凭证、令牌和密钥。", "预演恢复", () => {
      confirmExample("确认恢复备份？", `将用 ${backup} 的演示备份替换 ${sources.length} 个账户及历史记录。不会更改本机数据。`, "恢复此备份", () => {
        result.textContent = "演示恢复完成。实际恢复后，自动账户需重新授权。";
      });
    }, [["选择备份", `${backup} · 演示备份`]]);
  };

  // Reuse the public directory's labels, assets and summaries.
  const directory = $(".source-directory");
  const list = $("#catalog-list");
  const detail = $("#catalog-detail");
  const search = $("#catalog-search");
  const filter = $("#catalog-filter");
  const empty = $("#empty-catalog");
  const services = {
    "evm-watch-ethereum": "Ethereum RPC 地址",
    "evm-watch-bsc": "BNB Smart Chain RPC 地址",
    "plugin:coingecko": "Demo API 密钥",
  };
  const configured = new Set(["evm-watch-ethereum"]);
  const entries = [...directory.querySelectorAll("ui-tabs-tab")].map(tab => {
    const id = tab.getAttribute("value");
    const panel = directory.querySelector(`ui-tabs-panel[value="${id}"]`);
    const name = id === "longbridge" ? "长桥" : tab.querySelector("strong").textContent;
    const icon = tab.querySelector("img,svg");
    const service = services[id];
    const title = panel.querySelector("h3").textContent + (id.startsWith("evm-") ? " 观察钱包" : "");
    const summary = panel.querySelector("p").textContent;
    return { id, name, icon, title, service, summary, terms: [id, name, title, service, summary].join(" ").toLowerCase() };
  }).sort((a,b) => Number(!!b.service) - Number(!!a.service));
  let selected = entries[0];
  const catalog = $(".demo-catalog");
  const compact = () => preview.clientWidth <= 639;
  function select(entry) {
    selected = entry;
    list.querySelectorAll("button").forEach(button => button.setAttribute("aria-pressed", String(button.dataset.id === entry.id)));
    const { id, title, summary, service, icon } = entry;
    const count = sources.filter(source => source.plugin === id).length;
    const account = id.startsWith("evm-") ? "仅需公开地址" : id === "longbridge" ? "长桥只读授权" : "使用只读 API 凭证";
    detail.innerHTML = `
      <button type="button" class="text-action catalog-back">← 返回列表</button>
      <header><div><h4></h4><small></small></div></header>
      ${service ? `<div class="setting-row"><div>${service}<small>${configured.has(id) ? "已验证" : "未配置"}</small></div><button class="text-action" type="button" id="service-config">设置</button></div>` : ""}
      ${id === "plugin:coingecko" ? "" : `<div class="setting-row"><div>${count ? `已连接 ${count} 个账户` : "未连接账户"}</div><button class="text-action" type="button" id="example-account">添加账户 →</button></div>`}
      <details><summary>插件信息</summary><dl><div><dt>来源</dt><dd>官方集成</dd></div><div><dt>状态</dt><dd>已启用</dd></div></dl></details>`;
    const header = detail.querySelector("header");
    header.prepend(icon.cloneNode(true));
    header.querySelector("h4").textContent = title;
    header.querySelector("small").textContent = summary;
    detail.querySelector(".catalog-back").onclick = () => {
      catalog.classList.remove("show-detail");
      list.querySelector('[aria-pressed="true"]').focus();
    };
    if (service) $("#service-config").onclick = () => confirmExample(title, "使用示例值体验配置，不会发送请求或保存到设备。", "保存并验证", () => {
      configured.add(id);
      select(entry);
      $("#service-config").focus();
    }, [[service, id === "plugin:coingecko" ? "••••••••" : "https://rpc.example.invalid"]]);
    if ($("#example-account")) $("#example-account").onclick = () => confirmExample("添加账户", title + " · " + account + "。请在本机打开「资产 → 添加账户」。演示不会连接真实账户。", "查看支持平台", () => {
      document.querySelector("#sources").scrollIntoView();
    });
  }
  function renderCatalog() {
    const term = search.value.trim().toLowerCase();
    const matches = entries.filter(entry => filter.value !== "community" && entry.terms.includes(term));
    catalog.classList.remove("show-detail");
    empty.hidden = !!matches.length;
    catalog.hidden = !matches.length;
    empty.querySelector("span").textContent = term ? "没有找到匹配的插件。" : "暂无社区收录的插件。";
    list.replaceChildren(...matches.map(entry => {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.id = entry.id;
      button.append(entry.icon.cloneNode(true), entry.name);
      button.onclick = () => {
        select(entry);
        if (compact()) {
          catalog.classList.add("show-detail");
          detail.querySelector(".catalog-back").focus();
        }
      };
      return button;
    }));
    if (matches.length) select(matches.includes(selected) ? selected : matches[0]);
  }
  list.onkeydown = event => {
    if (!["ArrowDown","ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === "ArrowDown" ? event.target.nextElementSibling : event.target.previousElementSibling;
    next?.focus();
    if (!compact()) next?.click();
  };
  search.oninput = filter.onchange = renderCatalog;
  empty.querySelector("button").onclick = () => {
    search.value = "";
    filter.value = "all";
    renderCatalog();
    search.focus();
  };
  $("#install-example").onclick = () => confirmExample("安装插件", "可从 GitHub Release 安装，或导入本地插件包。演示不会下载或运行第三方代码。", "查看插件说明", () => {
    document.querySelector("#sources").scrollIntoView();
  });
  renderCatalog();
  return { open, close };
}
