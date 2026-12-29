"use strict";

(function initProductDemo() {
  const preview = document.querySelector(".product-preview");
  if (!preview || !window.customElements?.get("ui-radio-group") ||
      typeof demoPortfolio === "undefined" || typeof createDemoChart !== "function") return;

  const {
    books, rates, dates, last, sources, snapshots, records, benchmarks,
    convert, value, matchesBook, period,
  } = demoPortfolio;
  const $ = (selector) => document.querySelector(selector);
  const hint = $("#demo-hint");
  hint.addEventListener("payloadchange", (event) => {
    hint.querySelector("ui-tooltip-content").textContent = event.detail.value;
  });
  const searchHint = $("#demo-search-hint");
  searchHint.addEventListener("openchange", (event) => {
    if (event.detail.value && $(".command-trigger span").offsetWidth) event.preventDefault();
  });
  const dismissHint = () => {
    if (hint.open) hint.api.close();
    if (searchHint.open) searchHint.api.close();
  };
  window.addEventListener("scroll", dismissHint, true);
  window.addEventListener("resize", dismissHint);
  const tabs = preview.querySelector("ui-tabs");
  const status = $("#demo-status");
  const announce = (message) => { status.textContent = message; };
  const monthStart = dates.indexOf("2026-09-30");
  const state = {
    currency: "USD", masked: false,
    ranges: { overview: [monthStart, last], books: [monthStart, last] },
    snapshot: null, customOverview: false, assetDay: last, fromOverview: false,
    sources: [], category: null, small: false,
    book: "all", view: "performance", curve: "return",
    comparisons: new Set(benchmarks.map((benchmark) => benchmark.id)),
    day: last, calendarMetric: "profit", calendarView: "month",
    recordFilter: "all", page: 0,
  };

  const symbol = { USD: "$", CNY: "¥", HKD: "HK$" };
  const mask = "••••••";
  const decimal = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function number(value, signed = false) {
    const sign = value < -0.00499 ? "−" : signed && value > 0.00499 ? "+" : "";
    return sign + decimal.format(Math.abs(value));
  }
  const money = (value, signed = false) => state.masked ? mask : number(value, signed);
  const percent = (value, signed = false) => state.masked ? mask : number(value, signed) + "%";
  const change = (value) => state.masked || Math.abs(value) < 0.005 ? "" : value > 0 ? "positive" : "negative";
  const total = (day, source) => value(snapshots[day].filter((row) =>
    !source || row.source === source), state.currency);
  const periodOf = (start, end, book = state.book) => period(book, start, end, state.currency);
  const scope = () => books[state.book]?.name ?? "全部账本";
  const stamp = (day) => dates[day].slice(5).replace("-", "/");
  const interval = ([start, end]) => `${stamp(start)} – ${stamp(end)}`;
  const arrow = '<svg class="icon small" aria-hidden="true"><use href="#i-arrow" /></svg>';
  const onValue = (id, fn) => $(id).addEventListener("valuechange", ({ detail }) => fn(detail.value));
  const onToggle = (id, fn) => $(id).addEventListener("pressedchange", ({ detail }) => fn(detail.value));

  // Templates are built exclusively from bundled examples. Search text is only
  // compared to item labels and is never interpolated into HTML.
  function sourceName(source) {
    const icon = source.icon
      ? `<img src="assets/brands/${source.icon}" alt="" width="20" height="20" />`
      : '<svg class="icon" aria-hidden="true"><use href="#i-book" /></svg>';
    return `<span class="source-name" data-source="${source.id}">${icon}${source.name}</span>`;
  }

  function metric(label, amount, { prominent, direction, note = "", meta = "" } = {}) {
    return `<div class="metric${prominent ? " main-metric" : ""}">
      <div>${label}${meta ? `<small>${meta}</small>` : ""}</div>
      <strong class="money ${change(direction ?? 0)}">${amount}</strong>
      ${note ? `<small>${note}</small>` : ""}
    </div>`;
  }

  function changeInsight(label, start, end) {
    if (state.masked) return label;
    const summary = periodOf(start, end, "all");
    const parts = Object.entries(books).map(([id, book]) => ({
      name: book.name, ...periodOf(start, end, id),
    }));
    const effect = (title, key) => `<details>
      <summary>${title}<span class="money">${money(summary[key], true)}</span></summary>
      <dl class="value-list">${parts.map((part) => entry(part.name, money(part[key], true))).join("")}</dl>
    </details>`;
    return `<ui-popover>
      <ui-popover-trigger><button type="button" class="change-trigger">
        ${label}<svg class="icon small" aria-hidden="true"><use href="#i-down" /></svg>
      </button></ui-popover-trigger>
      <ui-popover-content class="change-insight" align="end" side-offset="8" collision-padding="16" hidden>
        <ui-popover-title class="sr-only">区间变动详情</ui-popover-title>
        <small>${dates[start]} – ${dates[end]}　${state.currency}</small>
        ${effect("投资盈亏", "profit")}${effect("账本净流入", "flow")}
        <dl class="value-list">${entry("汇率影响", money(0))}</dl>
        <strong>参考汇率</strong>
        <dl class="value-list">${["CNY", "HKD"].map((unit) =>
          entry("USD / " + unit, rates[unit].toFixed(4))).join("")}</dl>
      </ui-popover-content>
    </ui-popover>`;
  }

  function renderOverview() {
    const [start, end] = state.ranges.overview;
    const day = state.snapshot ?? end;
    const single = state.snapshot !== null;
    const prior = single ? day - 1 : start;
    const label = single ? "较上次完整记录变化" : "区间变动";
    const amount = total(day);
    const changeMetric = (label, prior, note) => {
      const base = total(prior);
      const diff = amount - base;
      return metric(label, `${money(diff, true)} <span>${percent(diff / base * 100, true)}</span>`, {
        note, direction: diff,
      });
    };
    const historical = single || state.customOverview;
    const title = single ? "历史资产快照" : historical ? "期末资产" : "总资产";
    const summary = $("#overview-summary");
    summary.classList.toggle("single-snapshot", single);
    const primary = metric(title, symbol[state.currency] + money(amount), {
      prominent: true, meta: historical ? dates[day] : "更新于 13:00",
    });
    const comparison = prior < 0 ? metric(label, "—", { note: "首个快照" }) :
      changeMetric(changeInsight(label, prior, day), prior, interval([prior, day]));
    if (single) summary.innerHTML = primary + comparison;
    else if (historical) {
      summary.innerHTML = primary + comparison + metric("起点资产", symbol[state.currency] +
        money(total(start)), { meta: dates[start] });
    } else summary.innerHTML = primary +
      changeMetric("今日变动", day - 1, "较 " + stamp(day - 1)) + comparison;

    $("#snapshot-tools").hidden = !historical;
    $("#snapshot-tools time").textContent = dates[day];
    $("#panel-overview th:last-child").textContent = single ? "较上次" : "区间变动";
    overviewChart.draw(dates.slice(start, end + 1).map((date, i) => ({
      date, day: start + i, value: total(start + i),
    })));
    renderDistribution(prior, day, amount);
  }

  function renderDistribution(start, day, amount) {
    const rows = sources.map((source) => {
      const balance = total(day, source);
      return { source, balance, share: 100 * balance / amount,
        diff: start < 0 ? null : balance - total(start, source) };
    });
    if (!state.masked) rows.sort((a, b) => b.balance - a.balance);
    let offset = 0;
    const segments = rows.map(({ source, share }) => {
      const arc = `<circle data-source="${source.id}" r="45" cx="50" cy="50" fill="none"
        pathLength="100" stroke-dasharray="${share} 100" stroke-dashoffset="${-offset}" />`;
      offset += share;
      return arc;
    });
    wheelTip.hidden = true;
    $("#source-wheel").innerHTML = state.masked
      ? '<div class="masked-ring">金额已隐藏</div>'
      : `<svg viewBox="0 0 100 100" aria-hidden="true">${segments.join("")}</svg>
      <div><strong>${rows.length}</strong><span>账户</span></div>`;
    $("#source-rows").innerHTML = rows.map(({ source, balance, share, diff }) =>
      `<tr data-source="${source.id}">
        <td><button type="button" class="source-link" data-visit="${source.id}">
          <i></i>${sourceName(source)}</button></td>
        <td class="money">${money(balance)}</td>
        <td>${state.masked ? mask : share.toFixed(1) + "%"}</td>
        <td class="money ${change(diff)}">${diff === null ? "—" : money(diff, true)}</td>
      </tr>`).join("");
  }

  function highlight(source) {
    if (state.masked) return;
    const row = source && $("#source-rows tr[data-source='" + source + "']");
    const center = $("#source-wheel div");
    center.children[0].textContent = row ? row.cells[2].textContent : sources.length;
    center.children[1].textContent = row ? row.cells[0].textContent.trim() : "账户";
    preview.querySelectorAll(".distribution :is(tr, circle)[data-source]").forEach((element) => {
      element.classList.toggle("highlighted", element.dataset.source === source);
    });
  }
  const distribution = $(".distribution");
  const wheelTip = document.createElement("div");
  wheelTip.className = "chart-tooltip";
  wheelTip.hidden = true;
  wheelTip.setAttribute("aria-hidden", "true");
  distribution.append(wheelTip);
  distribution.addEventListener("pointermove", event => {
    const id = event.target.closest("circle[data-source]")?.dataset.source;
    if (!id || state.masked || event.pointerType === "touch") {
      wheelTip.hidden = true;
      return;
    }
    const row = $("#source-rows tr[data-source='" + id + "']");
    wheelTip.textContent = [row.cells[0].textContent.trim(), row.cells[1].textContent,
      state.currency, row.cells[2].textContent].join("  ");
    wheelTip.hidden = false;
    const bounds = distribution.getBoundingClientRect();
    positionDemoTooltip(wheelTip, event.clientX - bounds.left, event.clientY - bounds.top, bounds.width, bounds.height);
  });
  distribution.addEventListener("pointerleave", () => { wheelTip.hidden = true; });
  for (const event of ["pointerover", "focusin"]) {
    distribution.addEventListener(event, ({ target }) => highlight(target.closest("[data-source]")?.dataset.source));
  }
  for (const event of ["pointerleave", "focusout"]) {
    distribution.addEventListener(event, () => highlight());
  }
  distribution.addEventListener("click", ({ target }) => {
    const source = target.closest("[data-visit], circle")?.dataset;
    if (!source) return;
    const day = state.snapshot ?? state.ranges.overview[1];
    setFilters([source.visit ?? source.source], day, true);
    openTab("assets");
  });
  $("#back-to-overview").addEventListener("click", () => {
    setFilters([]);
    openTab("overview");
  });
  $("#latest-snapshot").addEventListener("click", () => {
    if (state.customOverview) changeRange("overview", "30");
    else setSnapshot(null);
    $("#overview-chart svg").focus({ preventScroll: true });
  });
  function setSnapshot(day) {
    state.snapshot = day;
    renderOverview();
    announce(`正在查看 ${dates[day ?? state.ranges.overview[1]]} 的资产分布。`);
  }

  const picker = $("#source-picker");
  const query = $("#holding-search");
  const categories = ["证券", "交易所", "钱包", "手工"];
  picker.querySelector("ui-select-content").innerHTML = sources.map((source) =>
    `<ui-select-item value="${source.id}">${sourceName(source)}</ui-select-item>`).join("");
  function setFilters(ids, day = last, fromOverview = false) {
    state.sources = ids;
    state.assetDay = day;
    state.fromOverview = fromOverview;
    state.category = null;
    state.small = false;
    $("#hide-small").pressed = false;
    query.value = "";
    picker.value = ids;
    renderAssets();
  }
  onValue("#source-picker", (ids) => {
    state.sources = ids;
    state.category = null;
    renderAssets();
  });
  query.addEventListener("input", renderAssets);
  onToggle("#hide-small", (value) => {
    state.small = value;
    renderAssets();
  });
  $("#clear-filters").addEventListener("click", () => {
    setFilters([], state.assetDay, state.fromOverview);
    query.focus();
  });
  $("#holdings-categories").addEventListener("click", ({ target }) => {
    const type = target.closest("button")?.dataset.type;
    if (!type) return;
    state.category = type === state.category ? null : type;
    renderAssets();
    $(`.category-keys button[data-type="${type}"]`).focus({ preventScroll: true });
  });

  function renderCategories(rows) {
    const amount = value(rows, state.currency);
    const slices = categories.map((type) => ({
      type, length: 100 * value(rows.filter((row) => row.source.type === type), state.currency) / amount,
    })).filter(({ length }) => length > 0);
    const selected = (type) => type === state.category;
    const bars = state.masked ? "" : slices.map(({ type, length }) =>
      `<button type="button" tabindex="-1" aria-label="筛选${type}" data-type="${type}"
        aria-pressed="${selected(type)}" style="flex:${length}"></button>`).join("");
    const legend = slices.map(({ type, length }) =>
      `<button type="button" data-type="${type}" aria-pressed="${selected(type)}">
        <i></i>${type}${state.masked ? "" : " " + length.toFixed(1) + "%"}
      </button>`).join("");
    $("#holdings-categories").innerHTML =
      `<div class="category-strip">${bars}</div><div class="category-keys">${legend}</div>`;
  }

  const quantity = (row) => state.masked ? mask : row.quantity == null ? "—"
    : row.quantity.toLocaleString("en-US", { maximumFractionDigits: 6 });
  const price = (row) => row.price == null ? "—" : money(convert(row.price, row.source.book, state.currency));
  let groups = [];
  function renderAssets() {
    const selected = state.sources;
    picker.querySelector("ui-select-value").textContent = selected.length === 1
      ? sources.find((source) => source.id === selected[0]).name
      : selected.length && selected.length < sources.length ? `已选 ${selected.length} 个账户` : "全部账户";
    $("#snapshot-return").hidden = !state.fromOverview;
    $("#snapshot-return time").textContent = dates[state.assetDay];
    const rows = snapshots[state.assetDay].filter((row) => !selected.length || selected.includes(row.source.id));
    renderCategories(rows);
    const term = query.value.trim().toLowerCase();
    const small = !state.masked && state.small;
    $("#hide-small").hidden = state.masked;
    $("#hide-small").closest("ui-tooltip-trigger").payload = `隐藏市值低于 10 ${state.currency} 的持仓`;
    const byCode = new Map();
    for (const row of rows) {
      if (state.category && row.source.type !== state.category) continue;
      if (![row.code, row.name, row.source.name].some((text) => text.toLowerCase().includes(term))) continue;
      if (!byCode.has(row.code)) byCode.set(row.code, []);
      byCode.get(row.code).push(row);
    }
    groups = Array.from(byCode.values(), (parts) => ({
      ...parts[0], parts, total: value(parts, state.currency),
      quantity: parts[0].quantity == null ? null : parts.reduce((sum, part) => sum + part.quantity, 0),
    })).filter((row) => !small || row.total >= 10);
    if (!state.masked) groups.sort((a, b) => b.total - a.total);
    const sum = groups.reduce((total, row) => total + row.total, 0);
    const label = term || small ? "匹配市值" : selected.length || state.category ? "筛选合计" : "资产总额";
    $("#holdings-total").innerHTML = metric(`${label} · ${state.currency}`, money(sum), {
      prominent: true, meta: state.assetDay === last ? "更新于 13:00" : dates[state.assetDay],
    });
    $("[data-unit]").textContent = state.currency;
    $("#holding-rows").innerHTML = groups.map((row, index) => {
      const share = (row.total / sum * 100).toFixed(1);
      return `<tr>
        <td><ui-dialog-trigger for="demo-holding-dialog" payload="${index}">
          <button type="button" class="holding-name">${row.code} <small>${row.name}</small></button>
        </ui-dialog-trigger></td>
        <td>${row.parts.map((part) => sourceName(part.source)).join("")}</td>
        <td>${quantity(row)}</td><td class="money">${price(row)}</td>
        <td class="money">${money(row.total)}</td>
        <td>${state.masked ? mask : `<span class="share-bar"><i style="width:${share}%"></i></span>${share}%`}</td>
      </tr>`;
    }).join("") || '<tr><td colspan="6" class="demo-empty">没有匹配的持仓</td></tr>';
    $("#holding-count").textContent = `${groups.length} 项持仓`;
    $("#clear-filters").hidden = !(term || small || selected.length || state.category);
  }

  const detail = $("#demo-holding-dialog");
  detail.addEventListener("openchange", ({ detail: { value } }) => {
    const panel = $("#holding-detail");
    if (!value) return panel.replaceChildren();
    const row = groups[Number(detail.api.getPayload())];
    panel.innerHTML = metric(`${row.code} · ${row.name}`, symbol[state.currency] + money(row.total),
      { prominent: true, meta: dates[state.assetDay] }) +
      row.parts.map((part) => `<dl class="value-list">
        <div><dt>${sourceName(part.source)}</dt><dd>${money(part.amount)} ${books[part.source.book].currency}</dd></div>
        ${part.quantity == null ? "" : `<div><dt>数量</dt><dd>${quantity(part)}</dd></div>
          <div><dt>单价</dt><dd>${price(part)} ${state.currency}</dd></div>`}
      </dl>`).join("");
  });

  const chartOptions = (scope) => ({
    announce, selectRange: (start, end) => changeRange(scope, "custom", [start, end]),
  });
  const overviewChart = createDemoChart($("#overview-chart"), {
    ...chartOptions("overview"), selectDay: setSnapshot,
    presentation: () => ({
      number, format: money, unit: state.currency, label: "总资产",
      linear: $("#trend-line").value === "linear", masked: state.masked, selected: state.snapshot,
    }),
  });
  const bookChart = createDemoChart($("#book-chart"), {
    ...chartOptions("books"),
    presentation: () => ({
      number, format: (value) => money(value, true), label: scope(),
      linear: $("#trend-line").value === "linear", masked: state.masked, unit: state.curve === "return" ? "%" : state.currency,
    }),
  });

  function renderPerformance() {
    const [start, end] = state.ranges.books;
    const summary = periodOf(start, end);
    const today = periodOf(end - 1, end);
    $("#book-profit").innerHTML = metric("投资收益", money(summary.profit, true), {
      prominent: true, direction: summary.profit, meta: state.currency,
    });
    $("#book-metrics").innerHTML =
      metric("投资收益率", percent(summary.ratio, true), { direction: summary.ratio }) +
      metric(end === last ? "今日收益" : "当日收益", money(today.profit, true), { direction: today.profit }) +
      metric("区间净流入", money(summary.flow, true));
    $("#book-dates").textContent = interval([start, end]);
    const table = $("#book-performance-table");
    if (state.book === "all") {
      $("#book-breakdown").textContent = "账本表现";
      const items = Object.keys(books).map((id) => ({ id, ...periodOf(start, end, id) }));
      const maximum = Math.max(1, ...items.map((item) => Math.abs(item.profit)));
      table.innerHTML = `<thead><tr><th>账本</th><th>投资收益</th><th>收益率</th><th>净流入</th><th>期末资产</th></tr></thead>
        <tbody>${items.map(({ id, profit, ratio, flow, closing }) => `<tr>
          <td><button type="button" class="text-action" data-book="${id}">${books[id].name} ${arrow}</button></td>
          <td class="money ${change(profit)}"><div class="profit-measure">
            ${state.masked ? "" : `<span class="share-bar"><i style="width:${Math.abs(profit) / maximum * 100}%"></i></span>`}
            ${money(profit, true)}</div></td>
          <td class="money ${change(ratio)}">${percent(ratio, true)}</td>
          <td class="money">${money(flow, true)}</td><td class="money">${money(closing)}</td>
        </tr>`).join("")}</tbody>`;
    } else {
      $("#book-breakdown").textContent = "资产构成";
      const members = sources.filter((source) => source.book === state.book);
      table.innerHTML = `<thead><tr><th>账户</th><th>期初余额</th><th>期末余额</th><th>占比</th></tr></thead>
        <tbody>${members.map((source) => `<tr>
          <td>${sourceName(source)}</td><td class="money">${money(total(start, source))}</td>
          <td class="money">${money(total(end, source))}</td>
          <td>${percent(100 * total(end, source) / summary.closing)}</td>
        </tr>`).join("")}</tbody>`;
    }

    const ratio = state.curve === "return";
    $("#book-benchmark").hidden = !ratio;
    $("#benchmark-book").textContent = scope() + " " + percent(summary.ratio, true);
    const series = dates.slice(start, end + 1).map((date, i) => {
      const day = start + i;
      const result = periodOf(start, day);
      const events = summary.events.filter((entry) => entry.day === day).map((entry) => ({
        kind: entry.kind, value: entry.value, currency: books[entry.book].currency,
      }));
      return { day, date, value: ratio ? result.ratio : result.profit, events };
    });
    const compare = [];
    for (const { id, label, closes } of benchmarks) {
      const base = closes.get(dates[start]);
      const values = series.map(({ date }) => (closes.get(date) / base - 1) * 100);
      const active = state.comparisons.has(id);
      $(`[data-benchmark="${id}"] span`).textContent = active ? percent(values.at(-1), true) : "";
      if (ratio && active) compare.push({ id, label, values });
    }
    bookChart.draw(series, compare);
  }
  $("#book-performance-table").addEventListener("click", ({ target }) => {
    const id = target.closest("[data-book]")?.dataset.book;
    if (!id) return;
    $("#book-picker").value = id;
    selectBook(id);
    $(`#book-picker ui-radio[value="${id}"]`).focus({ preventScroll: true });
  });
  preview.querySelectorAll("[data-benchmark]").forEach((toggle) => {
    toggle.addEventListener("pressedchange", ({ detail }) => {
      const id = toggle.dataset.benchmark;
      if (detail.value) state.comparisons.add(id);
      else state.comparisons.delete(id);
      renderPerformance();
    });
  });
  onValue("#book-curve", (value) => {
    state.curve = value;
    renderPerformance();
  });

  const months = [...new Set(dates.map((date) => date.slice(0, 7)))].map((prefix) => ({
    label: Number(prefix.slice(-2)) + " 月",
    first: dates.indexOf(prefix + "-01"),
    end: dates.findLastIndex((date) => date.startsWith(prefix)),
  }));
  const monthOf = (day) => months.findIndex((month) => day <= month.end);
  const daily = (day) => periodOf(Math.max(0, day - 1), day);
  const monthly = (month) => periodOf(Math.max(0, month.first - 1), month.end);
  const entry = (name, amount) => `<div><dt>${name}</dt><dd class="money">${amount}</dd></div>`;

  function renderCalendar() {
    const year = state.calendarView === "year";
    const index = monthOf(state.day);
    const month = months[index];
    const summary = year ? periodOf(0, last) : monthly(month);
    const metricName = year ? "年" : "月";
    $("#calendar-total").innerHTML =
      metric(metricName + "收益 · " + state.currency, money(summary.profit, true), { direction: summary.profit }) +
      metric("收益率", percent(summary.ratio, true), { direction: summary.ratio });
    $("#month-label").textContent = year ? "2026 年" : "2026 年 " + month.label;
    $("#prev-month").disabled = year || index === 0;
    $("#next-month").disabled = year || index === months.length - 1;
    const grid = $("#calendar-grid");
    grid.classList.toggle("year-grid", year);
    const cell = (day, title, stats, selected) => {
      const flows = state.calendarMetric === "flow";
      const reading = flows ? stats.flow : stats.profit;
      const text = flows && !stats.events.length ? "—" : money(reading, true);
      const label = (year ? title : dates[day]) + (flows ? " 净流入 " : " 收益 ") + text;
      const sign = state.masked || !reading ? "" : reading > 0 ? "+" : "−";
      return `<button type="button" aria-pressed="${selected}" data-day="${day}" aria-label="${label}">
        <span>${title}${!state.masked && stats.events.length ? "<i></i>" : ""}</span>
        ${year ? "" : `<span class="day-sign" aria-hidden="true">${sign}</span>`}
        <span class="money ${flows ? "" : change(reading)}">${text}</span>
      </button>`;
    };
    if (year) {
      grid.innerHTML = months.map((item, i) => cell(item.end, item.label, monthly(item), i === index)).join("");
    } else {
      const offset = (new Date(dates[month.first]).getUTCDay() + 6) % 7;
      grid.innerHTML = [..."一二三四五六日"].map((day) => `<span>周${day}</span>`).join("") +
        '<span aria-hidden="true"></span>'.repeat(offset) +
        dates.slice(month.first, month.end + 1).map((_, i) => {
          const day = month.first + i;
          return cell(day, i + 1, daily(day), day === state.day);
        }).join("");
    }

    const details = year ? monthly(month) : daily(state.day);
    const term = year ? "当月" : "当日";
    $("#day-detail").innerHTML = `<h3>${year ? "2026 年 " + month.label : dates[state.day]}</h3>
      <div class="day-metrics">
        ${metric(term + "收益", money(details.profit, true), { direction: details.profit })}
        ${metric("收益率", percent(details.ratio, true), { direction: details.ratio })}
      </div>
      <dl class="value-list">
        ${entry("期初余额", money(details.opening))}
        ${entry("净流入", money(details.flow, true))}
        ${entry("期末余额", money(details.closing))}
      </dl>
      <h4>${term}流水</h4>
      ${details.events.length ? `<dl class="value-list">${details.events.map((event) =>
        entry(books[event.book].name + " " + event.kind,
          money(event.value, true) + " " + books[event.book].currency)).join("")}</dl>`
        : `<p>${term}没有出入金</p>`}`;
  }
  $("#calendar-grid").addEventListener("click", ({ target }) => {
    const day = target.closest("button")?.dataset.day;
    if (!day) return;
    state.day = Number(day);
    renderCalendar();
    $(`#calendar-grid [data-day="${day}"]`).focus({ preventScroll: true });
    announce($("#day-detail").innerText);
  });
  onValue("#calendar-view", (value) => {
    state.calendarView = value;
    renderCalendar();
  });
  onValue("#calendar-metric", (value) => {
    state.calendarMetric = value;
    renderCalendar();
  });
  for (const [id, step] of [["#prev-month", -1], ["#next-month", 1]]) {
    $(id).addEventListener("click", () => {
      state.day = months[monthOf(state.day) + step].end;
      renderCalendar();
      announce($("#month-label").textContent);
    });
  }

  function renderRecords() {
    const filtered = records.filter((row) => matchesBook(state.book, row.book) &&
      (state.recordFilter === "all" || (row.kind === "历史估值") === (state.recordFilter === "valuation")));
    const size = 8;
    const count = Math.ceil(filtered.length / size);
    const first = size * state.page;
    $("#record-rows").innerHTML = filtered.slice(first, first + size).map((row) =>
      `<tr><td>${dates[row.day]}</td><td>${books[row.book].name}</td><td>${row.kind}</td>
        <td class="money">${money(row.value, row.kind === "入金" || row.kind === "出金")}</td>
        <td>${books[row.book].currency}</td></tr>`).join("");
    $("#record-count").textContent = `${filtered.length} 条记录　${state.page + 1} / ${count}`;
    $("#prev-records").disabled = !state.page;
    $("#next-records").disabled = state.page + 1 === count;
  }
  $("#prev-records").addEventListener("click", () => { state.page--; renderRecords(); });
  $("#next-records").addEventListener("click", () => { state.page++; renderRecords(); });
  onValue("#record-filter", (filter) => {
    state.recordFilter = filter;
    state.page = 0;
    renderRecords();
  });
  function renderBooks() {
    $("#book-performance").hidden = state.view !== "performance";
    $("#book-calendar").hidden = state.view !== "calendar";
    $("#book-records").hidden = state.view !== "records";
    if (state.view === "calendar") renderCalendar();
    else if (state.view === "records") renderRecords();
    else renderPerformance();
  }
  function selectBook(id) {
    state.book = id;
    state.page = 0;
    renderBooks();
  }
  function selectView(view) {
    state.view = view;
    $("#book-view").value = view;
    if (view === "records") {
      state.page = 0;
      state.recordFilter = "all";
      $("#record-filter").value = "all";
    }
    renderBooks();
  }
  onValue("#book-picker", selectBook);
  onValue("#book-view", selectView);

  const dialog = $("#demo-range-dialog");
  const startField = $("#demo-range-start");
  const endField = $("#demo-range-end");
  const error = $("#range-error");
  let rangeScope;
  function changeRange(scope, preset, custom) {
    const start = preset === "7" ? last - 6 : preset === "30" ? monthStart : 0;
    const range = custom ?? [start, last];
    state.ranges[scope] = range;
    const trigger = $("#" + scope + "-custom-range");
    trigger.querySelector("span").textContent = interval(range);
    trigger.toggleAttribute("data-active", !!custom);
    trigger.setAttribute("aria-description", interval(range));
    $("#" + scope + "-range").value = custom ? null : preset;
    if (scope === "overview") {
      state.snapshot = null;
      state.customOverview = !!custom;
      renderOverview();
    } else renderPerformance();
    announce(`展示 ${dates[range[0]]} 至 ${dates[range[1]]} 的虚构走势。`);
  }
  for (const scope of ["overview", "books"]) {
    onValue("#" + scope + "-range", (preset) => changeRange(scope, preset));
  }
  dialog.addEventListener("openchange", ({ detail }) => {
    if (!detail.value) return;
    rangeScope = dialog.api.getPayload();
    const [start, end] = state.ranges[rangeScope];
    startField.value = dates[start];
    endField.value = dates[end];
    error.textContent = "";
  });
  dialog.querySelector("form").addEventListener("input", () => { error.textContent = ""; });
  dialog.querySelector("form").addEventListener("submit", (event) => {
    event.preventDefault();
    const start = dates.indexOf(startField.value);
    const end = dates.indexOf(endField.value);
    if (start < 0 || end < 0 || start >= end) {
      error.textContent = "请选择演示范围内的日期，结束日期需晚于开始日期。";
      return;
    }
    changeRange(rangeScope, "custom", [start, end]);
    dialog.api.close();
  });

  const settings = createDemoSettings(preview, { sources, redraw: renderAll, goHome: () => openTab("overview") });
  function openTab(name) {
    settings.close();
    tabs.api.select(name);
    requestAnimationFrame(() => {
      $(`#tab-${name}`).focus({ preventScroll: true });
    });
  }
  tabs.addEventListener("valuechange", ({ detail, target }) => {
    if (target !== tabs) return;
    settings.close();
    overviewChart.reset();
    bookChart.reset();
    // Paint a newly visible panel without waiting for a resize notification.
    if (detail.value === "books") queueMicrotask(bookChart.layout);
    if (detail.value === "overview") queueMicrotask(overviewChart.layout);
    $("#preview-tip").textContent = {
      overview: "选择曲线上的日期，查看当天的资产分布",
      assets: "按账户筛选，或搜索代码和名称查看持仓",
      books: "切换账本，查看区间收益与每日记录",
    }[detail.value];
    if (preview.getBoundingClientRect().top < $(".site-header").offsetHeight) {
      preview.scrollIntoView({ block: "start" });
    }
  });
  const search = $("#demo-search-dialog");
  const field = $("#demo-search");
  const commands = [
    { label: "总览", tab: "overview" },
    { label: "资产", tab: "assets" },
    { label: "收益分析", tab: "books", view: "performance" },
    { label: "每日记录", tab: "books", view: "calendar" },
    { label: "管理记录", tab: "books", view: "records" },
    { label: "设置 · 偏好", section: "preferences" },
    { label: "设置 · 安全", section: "security" },
    { label: "设置 · 数据与维护", section: "data" },
    { label: "设置 · 插件市场", section: "plugins" },
    ...sources.map((source) => ({ label: source.name, source: source.id, tab: "assets" })),
    ...Array.from(new Map(snapshots[last].map(({ code, name }) =>
      [code, { label: code + " " + name, term: code, tab: "assets" }])).values()),
  ];
  const matches = $("#demo-matches");
  function updateMatches() {
    const term = field.value.trim().toLowerCase();
    matches.innerHTML = commands.map(({ label, source, term: code }, index) =>
      (!term ? index < 5 : label.toLowerCase().includes(term)) ?
        `<button type="button" data-command="${index}">${label}<small>${source ? "账户" : code ? "持仓" : "页面"}</small></button>`
        : "").join("") || "<p>没有匹配的页面或资产</p>";
  }
  search.addEventListener("openchange", ({ detail }) => {
    if (!detail.value) return;
    field.value = "";
    updateMatches();
  });
  field.addEventListener("input", updateMatches);
  search.addEventListener("keydown", (event) => {
    if (!["ArrowDown", "ArrowUp", "Enter"].includes(event.key)) return;
    const items = [...matches.querySelectorAll("button")];
    if (event.key === "Enter") {
      if (document.activeElement === field) items[0]?.click();
      return;
    }
    event.preventDefault();
    const current = items.indexOf(document.activeElement);
    const index = event.key === "ArrowDown" ? current + 1 : current - 1;
    (items[index] ?? field).focus();
  });
  matches.addEventListener("click", ({ target }) => {
    const item = target.closest("button");
    if (!item) return;
    const command = commands[item.dataset.command];
    search.api.close();
    if (command.section) return settings.open(command.section);
    if (command.view) selectView(command.view);
    if (command.tab === "assets") {
      setFilters(command.source ? [command.source] : []);
      query.value = command.term ?? "";
      renderAssets();
    }
    openTab(command.tab);
  });
  document.addEventListener("keydown", (event) => {
    if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k") return;
    const rect = preview.getBoundingClientRect();
    if (rect.top > innerHeight / 2 || rect.bottom < innerHeight / 2 || $("ui-dialog-content:not([hidden])")) return;
    event.preventDefault();
    $(".command-trigger").click();
  });
  if (!navigator.platform.includes("Mac")) $(".command-trigger kbd").textContent = "Ctrl+K";

  const privacy = $("#privacy-toggle");
  function renderAll() {
    renderOverview();
    renderAssets();
    renderBooks();
    // Also replace readings in the two inactive, keep-mounted views.
    if (state.view !== "performance") renderPerformance();
    if (state.view !== "calendar") renderCalendar();
    if (state.view !== "records") renderRecords();
  }
  onValue("#demo-currency", (value) => {
    if (!Object.hasOwn(rates, value)) return;
    state.currency = value;
    $("#demo-currency ui-select-value").textContent = value;
    renderAll();
    announce(`总览、资产和收益已切换到 ${value}，原币记录不变。`);
  });
  onToggle("#privacy-toggle", (value) => {
    state.masked = value;
    preview.dataset.private = String(value);
    privacy.querySelector("use").setAttribute("href", value ? "#i-eye-off" : "#i-eye");
    const action = value ? "显示演示金额" : "隐藏演示金额";
    privacy.querySelector("button").setAttribute("aria-label", action);
    privacy.closest("ui-tooltip-trigger").payload = action;
    renderAll();
    announce(value ? "演示金额和收益率已隐藏。" : "演示金额已显示。");
  });

  preview.querySelectorAll("[disabled]").forEach((element) => element.removeAttribute("disabled"));
  $(".preview-workspace").hidden = false;
  renderAll();
  $(".preview-explanation").hidden = true;
  $(".preview-caption > span:last-child").hidden = false;
})();
