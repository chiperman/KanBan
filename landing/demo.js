"use strict";

(function initProductDemo() {
  const preview = document.querySelector(".product-preview");
  if (!preview || !customElements.get("ui-radio-group")) return;

  // Public, fixed examples only. This module never connects to an account,
  // reads browser storage, or calls the KanBan backend.
  const rates = { USD: 1, CNY: 7.2, HKD: 7.78 };
  const books = {
    us: {
      name: "美股",
      currency: "USD",
      total: 124820.1,
      investment: 96000,
      records: [80000, 16000],
    },
    cn: {
      name: "A 股",
      currency: "CNY",
      total: 531204.18,
      investment: 420000,
      records: [350000, 70000],
    },
    crypto: {
      name: "虚拟货币",
      currency: "USD",
      total: 50031.96,
      investment: 37400,
      records: [30000, 7400],
    },
  };
  const total =
    Math.round(
      (books.us.total + books.cn.total / rates.CNY + books.crypto.total) * 100,
    ) / 100;
  const dates = Array.from({ length: 91 }, (_, index) =>
    new Date(Date.UTC(2026, 7, 7 + index)).toISOString().slice(0, 10),
  );
  const demoBenchmarks = [
    { id: "spx", label: "标普 500", drift: 0.11, swing: 1.8, phase: 0.2 },
    { id: "ndx", label: "纳斯达克 100", drift: 0.19, swing: 3, phase: 0.6 },
  ].map(({ id, label, drift, swing, phase }) => {
    let close = 100;
    const closes = new Map(
      dates.map((date, index) => {
        const shanghaiWeekday = new Date(date).getUTCDay();
        if (shanghaiWeekday >= 2) {
          close =
            100 +
            index * drift +
            swing *
              (Math.sin(index * 0.22 + phase) +
                0.4 * Math.sin(index * 1.14 + phase));
        }
        return [date, close];
      }),
    );
    return { id, label, closes };
  });
  // All demo views share these fictional valuations and the same two funding
  // records. No account state or application financial engine runs on this page.
  for (const [bookIndex, book] of Object.values(books).entries()) {
    book.observations = dates.map((date, index) => {
      const progress = index / (dates.length - 1);
      const growth =
        progress +
        Math.sin(index * 0.26 + bookIndex) * progress * (1 - progress) * 0.3;
      return {
        date,
        value:
          Math.round(
            (book.records[0] +
              (date >= "2026-09-18" ? book.records[1] : 0) +
              (book.total - book.investment) * growth) *
              100,
          ) / 100,
      };
    });
  }
  // Keep the illustrated daily change consistent with the latest two totals.
  books.us.observations.at(-2).value =
    Math.round(
      (total -
        1284.6 -
        books.cn.observations.at(-2).value / rates.CNY -
        books.crypto.observations.at(-2).value) *
        100,
    ) / 100;
  const observations = dates.map((date, index) => ({
    date,
    value:
      Math.round(
        Object.values(books).reduce(
          (sum, book) =>
            sum + book.observations[index].value / rates[book.currency],
          0,
        ) * 100,
      ) / 100,
  }));
  const inRange = (series, range) =>
    range === "all" ? series : series.slice(-Number(range));

  // Modified Dietz for the fixed example only, matching the product's funding
  // boundary: start-day flows are already in the start valuation.
  function bookPerformance(book, start, end, cumulative) {
    const opening = book.records[0];
    const deposit = book.records[1];
    const depositDay = "2026-09-18";
    const startDay = cumulative ? dates[0] : start.date;
    const startValue = cumulative ? opening : start.value;
    const flow = depositDay > startDay && depositDay <= end.date ? deposit : 0;
    const span = Date.parse(end.date) - Date.parse(startDay);
    const profit = end.value - startValue - flow;
    const denominator =
      startValue +
      (flow * (Date.parse(end.date) - Date.parse(depositDay))) / (span || 1);
    return {
      total: end.value,
      investment: cumulative ? opening + flow : flow,
      profit,
      return: span === 0 ? 0 : (profit / denominator) * 100,
    };
  }
  const dayLabel = (date) => date.slice(5).replace("-", ".");
  const number = (value, signed = false) => {
    const formatted = Math.abs(value).toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    return `${value < 0 ? "−" : signed ? "+" : ""}${formatted}`;
  };

  // Steffen monotone interpolation, matching Recharts' monotoneX curve.
  // It passes through every observation without introducing artificial extrema.
  function curve(points) {
    if (points.length === 1) return `M${points[0].x},${points[0].y}`;
    if (points.length === 2)
      return `M${points[0].x},${points[0].y}L${points[1].x},${points[1].y}`;
    const slopes = points
      .slice(1)
      .map(
        (point, index) =>
          (point.y - points[index].y) / (point.x - points[index].x),
      );
    const tangents = points.map((point, index) => {
      if (index === 0 || index === points.length - 1) return 0;
      const before = slopes[index - 1],
        after = slopes[index];
      const left = point.x - points[index - 1].x,
        right = points[index + 1].x - point.x;
      const weighted = (before * right + after * left) / (left + right);
      return (
        (Math.sign(before) + Math.sign(after)) *
        Math.min(Math.abs(before), Math.abs(after), Math.abs(weighted) / 2)
      );
    });
    tangents[0] = (3 * slopes[0] - tangents[1]) / 2;
    tangents[points.length - 1] = (3 * slopes.at(-1) - tangents.at(-2)) / 2;
    return points.reduce((path, point, index) => {
      if (index === 0) return `M${point.x},${point.y}`;
      const prior = points[index - 1],
        width = (point.x - prior.x) / 3;
      return `${path}C${prior.x + width},${prior.y + tangents[index - 1] * width} ${point.x - width},${point.y - tangents[index] * width} ${point.x},${point.y}`;
    }, "");
  }

  // Same calendar cadence as src/ui/asset-trend/date-axis.tsx.
  function calendarTicks(days, width) {
    const span = (Date.parse(days.at(-1)) - Date.parse(days[0])) / 86400000;
    const monthly = span > 62,
      gap = monthly ? 44 : 56;
    const position = (index) =>
      days.length === 1 ? width / 2 : (index / (days.length - 1)) * width;
    const candidates = (step) =>
      days.flatMap((day, index) => {
        if (index === 0) return [{ day, index }];
        if (monthly)
          return day.slice(0, 7) !== days[index - 1].slice(0, 7) &&
            (Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1) %
              step ===
              0
            ? [{ day, index }]
            : [];
        return index % step === 0 ||
          day.endsWith("-01-01") ||
          index === days.length - 1
          ? [{ day, index }]
          : [];
      });
    const steps = monthly
      ? [1, 2, 3, 6, 12, 24, 60, 120]
      : [1, 2, 3, 7, 14, 28, 56];
    const step =
      steps.find((value) =>
        !monthly
          ? (span / value) * gap <= width
          : candidates(value)
              .slice(2)
              .every(
                (tick, index) =>
                  position(tick.index) -
                    position(candidates(value)[index + 1].index) >=
                  gap,
              ),
      ) ?? steps.at(-1);
    const selected = [];
    for (const tick of candidates(step)) {
      const previous = selected.at(-1);
      if (previous && position(tick.index) - position(previous.index) < gap) {
        if (
          tick.day.slice(0, 4) === previous.day.slice(0, 4) &&
          !(!monthly && tick.day === days.at(-1) && selected.length > 1)
        )
          continue;
        selected.pop();
      }
      selected.push(tick);
    }
    return selected.map(({ day, index }, tickIndex) => ({
      index,
      label: monthly ? `${Number(day.slice(5, 7))}月` : dayLabel(day),
      year:
        tickIndex === 0 ||
        day.slice(0, 4) !== selected[tickIndex - 1].day.slice(0, 4)
          ? day.slice(0, 4)
          : null,
      anchor:
        position(index) < gap / 2
          ? "start"
          : position(index) > width - gap / 2
            ? "end"
            : "middle",
    }));
  }

  const state = {
    currency: "USD",
    private: false,
    range: "all",
    book: "us",
    bookRange: "all",
    customRanges: { overview: null, books: null },
    benchmarks: new Set(demoBenchmarks.map(({ id }) => id)),
    bookCurve: "total",
    recordFilter: "funds",
  };
  const status = document.querySelector("#demo-status");
  const tabs = preview.querySelector("ui-tabs");
  const announce = (message) => {
    status.textContent = message;
  };
  const readMoney = (value, signed = false) =>
    state.private ? "••••••" : number(value, signed);
  const moneyMeasure = document.createElement("canvas").getContext("2d");

  function updateMoney() {
    preview.dataset.private = String(state.private);
    preview.querySelectorAll(".money").forEach((element) => {
      if (element.dataset.unavailable === "true") {
        element.textContent = "数据不足";
        element.style.minInlineSize = "";
        return;
      }
      const value = Number(element.dataset.value);
      const converted =
        value * (element.dataset.native ? 1 : rates[state.currency]);
      const signed = element.hasAttribute("data-signed");
      const style = getComputedStyle(element);
      moneyMeasure.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      moneyMeasure.letterSpacing = style.letterSpacing;
      element.style.minInlineSize = `${Math.ceil(moneyMeasure.measureText(number(converted, signed)).width)}px`;
      element.textContent = readMoney(converted, signed);
    });
    preview.querySelectorAll("[data-currency]").forEach((element) => {
      element.textContent = state.currency;
    });
    overviewChart.refresh();
    bookChart.refresh();
  }

  // Static equivalent of asset-trend/{value-plot,plot-parts,tooltip,date-axis}.
  // Draw in CSS pixels so chart text, 8px dots and markers retain product sizes.
  function createChart(chart, presentation) {
    const svg = chart.querySelector("svg");
    svg.setAttribute("tabindex", "0");
    svg.setAttribute(
      "aria-label",
      `${svg.getAttribute("aria-label")}，按左右方向键查看每日金额`,
    );
    const tooltip = chart.querySelector(".chart-tooltip");
    const mainLine = svg.querySelector(".chart-line");
    const benchmarkTooltip = tooltip.querySelector(".tooltip-benchmarks");
    const benchmarkLayer = svg.querySelector(".chart-benchmarks");
    const marker = chart.querySelector(".chart-active");
    const crosshair = chart.querySelector(".chart-crosshair");
    const full = chart.id === "book-chart";
    const namespace = "http://www.w3.org/2000/svg";
    const textMeasure = document.createElement("canvas").getContext("2d");
    const id = chart.id;
    let shown = [];
    let benchmarkSeries = [];
    let points = [];
    let inspected = null;
    let frame = {
      left: 8,
      right: 492,
      top: 12,
      bottom: 206,
      width: 500,
      height: 256,
    };
    const node = (name, attributes = {}, text) => {
      const element = document.createElementNS(namespace, name);
      for (const [key, value] of Object.entries(attributes))
        element.setAttribute(key, value);
      if (text !== undefined) element.textContent = text;
      return element;
    };
    const measure = (text, font = "Doto") => {
      textMeasure.font = `500 12px "${font}"`;
      return textMeasure.measureText(text).width;
    };
    const rawAxisValue = (value) =>
      `${number(value)}${presentation().unit === "%" ? "%" : ""}`;
    const axisValue = (value) =>
      state.private ? "••••••" : rawAxisValue(value);
    const dateLabel = (date) =>
      `${date.slice(0, 4)} 年 ${date.slice(5, 7)} 月 ${date.slice(8)} 日`;
    function reset() {
      inspected = null;
      tooltip.hidden = true;
      crosshair.setAttribute("hidden", "");
      marker.setAttribute("hidden", "");
    }
    function inspect(index, keyboard = false, pointerX = null) {
      if (!shown.length || chart.hidden) return;
      inspected = Math.max(0, Math.min(shown.length - 1, index));
      const point = points[inspected];
      const observation = shown[inspected];
      const { format, unit, label } = presentation();
      marker.setAttribute("cx", point.x);
      marker.setAttribute("cy", point.y);
      marker.removeAttribute("hidden");
      const cursor = Math.max(
        frame.left,
        Math.min(frame.right, pointerX ?? point.x),
      );
      crosshair.setAttribute("x1", cursor);
      crosshair.setAttribute("x2", cursor);
      crosshair.removeAttribute("hidden");
      tooltip.querySelector(".tooltip-day").textContent = dateLabel(
        observation.date,
      );
      const value = document.createElement("span");
      value.textContent = format(observation.value);
      const currency = document.createElement("span");
      currency.className = "tooltip-unit";
      currency.textContent = unit;
      const primary = tooltip.querySelector(".tooltip-value");
      primary.replaceChildren(value, currency);
      if (benchmarkSeries.length) {
        const name = document.createElement("span");
        name.className = "tooltip-value-label";
        name.textContent = label;
        primary.prepend(name);
      }
      const benchmarkReadings = benchmarkSeries.map(({ id, label, values }) => ({
        id,
        label,
        value: `${format(values[inspected])}${unit}`,
      }));
      benchmarkTooltip?.replaceChildren(
        ...benchmarkReadings.map(({ id, label, value }) => {
          const row = document.createElement("div");
          row.className = `tooltip-benchmark benchmark--${id}`;
          const name = document.createElement("span");
          name.textContent = label;
          const reading = document.createElement("span");
          reading.textContent = value;
          row.append(name, reading);
          return row;
        }),
      );
      tooltip
        .querySelectorAll(".tooltip-event")
        .forEach((element) => element.remove());
      for (const event of observation.events ?? []) {
        const row = document.createElement("small");
        row.className = "tooltip-event";
        row.dataset.kind = event.kind;
        const label = document.createElement("span");
        label.textContent = `${event.kind === "opening" ? "期初本金" : "入金"} ${readMoney(event.value, event.kind === "deposit")}`;
        const eventUnit = document.createElement("span");
        eventUnit.textContent = event.currency;
        row.append(label, eventUnit);
        tooltip.append(row);
      }
      tooltip.hidden = false;
      const x =
        point.x + 10 + tooltip.offsetWidth <= frame.width
          ? point.x + 10
          : point.x - tooltip.offsetWidth - 10;
      const y =
        point.y + 10 + tooltip.offsetHeight <= frame.height
          ? point.y + 10
          : point.y - tooltip.offsetHeight - 10;
      tooltip.style.left = `${Math.max(0, Math.min(frame.width - tooltip.offsetWidth, x))}px`;
      tooltip.style.top = `${Math.max(0, y)}px`;
      if (keyboard)
        announce(
          [
            observation.date,
            `${label ?? "虚构示例"} ${value.textContent} ${unit}`,
            ...benchmarkReadings.map(({ label, value }) => `${label} ${value}`),
          ].join("，"),
        );
    }
    function trackPointer(event) {
      if (!shown.length) return;
      const bounds = svg.getBoundingClientRect();
      const x = ((event.clientX - bounds.left) / bounds.width) * frame.width;
      const y = ((event.clientY - bounds.top) / bounds.height) * frame.height;
      if (
        x < frame.left ||
        x > frame.right ||
        y < frame.top ||
        y > frame.bottom
      )
        return reset();
      inspect(
        Math.round(
          ((x - frame.left) / (frame.right - frame.left)) * (shown.length - 1),
        ),
        false,
        x,
      );
    }
    svg.addEventListener("pointermove", trackPointer);
    svg.addEventListener("pointerdown", trackPointer);
    for (const event of ["pointerleave", "pointercancel", "blur"])
      svg.addEventListener(event, reset);
    svg.addEventListener("keydown", (event) => {
      if (
        !["ArrowLeft", "ArrowRight", "Home", "End", "Escape"].includes(
          event.key,
        )
      )
        return;
      event.preventDefault();
      if (event.key === "Escape") return reset();
      inspect(
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? shown.length - 1
            : (inspected ?? shown.length - 1) +
              (event.key === "ArrowLeft" ? -1 : 1),
        true,
      );
    });
    function draw() {
      const bounds = chart.getBoundingClientRect();
      if (!shown.length || bounds.width === 0) return;
      reset();
      const width = bounds.width;
      const height = bounds.height;
      svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
      const values = shown.map((point) => point.value);
      const allValues = values.concat(
        ...benchmarkSeries.map(({ values }) => values),
      );
      const minimum = Math.min(...allValues);
      const maximum = Math.max(...allValues);
      const padding =
        maximum === minimum
          ? Math.max(Math.abs(maximum) * 0.1, 1)
          : (maximum - minimum) * 0.08;
      const lower = minimum - padding;
      const upper = maximum + padding;
      const rawStep = (upper - lower) / 4;
      const magnitude = 10 ** Math.floor(Math.log10(rawStep));
      const step =
        ([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(
          (value) => value * magnitude >= rawStep,
        ) ?? 10) * magnitude;
      const ticks = [lower];
      for (let value = lower + step; value < upper - step * 0.1; value += step)
        ticks.push(value);
      ticks.push(upper);
      const left = full
        ? Math.ceil(
            Math.max(
              measure("••••••"),
              ...ticks.map((value) => measure(rawAxisValue(value))),
            ),
          ) + 16
        : 8;
      frame = {
        left,
        right: width - (full ? 12 : 8),
        top: full ? 12 : 32,
        bottom: height - (full ? 50 : 32),
        width,
        height,
      };
      const plotHeight = frame.bottom - frame.top;
      const plotWidth = frame.right - frame.left;
      const yFor = (value) =>
        frame.bottom - ((value - lower) / (upper - lower)) * plotHeight;
      const coordinates = (values) =>
        values.map((value, index) => ({
          x:
            left +
            (shown.length === 1 ? 0.5 : index / (shown.length - 1)) * plotWidth,
          y: yFor(value),
        }));
      points = coordinates(values);
      benchmarkLayer?.replaceChildren(
        ...benchmarkSeries.map(({ id, values }) =>
          node("path", {
            class: `chart-line chart-benchmark benchmark--${id}`,
            d: curve(coordinates(values)),
          }),
        ),
      );
      const pattern = node("pattern", {
        id: `${id}-dots`,
        width: 8,
        height,
        patternUnits: "userSpaceOnUse",
      });
      const rows = Math.ceil(plotHeight / 8);
      for (let row = 0; row < rows; row++)
        pattern.append(
          node("circle", {
            cx: 4,
            cy: frame.top + row * 8 + 4,
            r: 1,
            fill: "var(--display)",
            opacity: 0.72 * (1 - row / rows),
          }),
        );
      const glow = node("filter", {
        id: `${id}-glow`,
        filterUnits: "userSpaceOnUse",
        x: frame.left - 24,
        y: frame.top - 24,
        width: plotWidth + 48,
        height: plotHeight + 48,
        "color-interpolation-filters": "sRGB",
      });
      const wide = node("feComponentTransfer", { result: "wideGlow" });
      wide.append(node("feFuncA", { type: "linear", slope: 0.24 }));
      const near = node("feComponentTransfer", {
        in: "nearGlow",
        result: "softGlow",
      });
      near.append(node("feFuncA", { type: "linear", slope: 0.4 }));
      const merge = node("feMerge");
      for (const input of ["wideGlow", "softGlow", "SourceGraphic"])
        merge.append(node("feMergeNode", { in: input }));
      glow.append(
        node("feGaussianBlur", { in: "SourceGraphic", stdDeviation: 6 }),
        wide,
        node("feGaussianBlur", {
          in: "SourceGraphic",
          result: "nearGlow",
          stdDeviation: 2,
        }),
        near,
        merge,
      );
      svg.querySelector("defs").replaceChildren(pattern, glow);
      const path = curve(points);
      mainLine.setAttribute("d", path);
      mainLine.setAttribute("filter", `url(#${id}-glow)`);
      const area = svg.querySelector(".chart-area");
      area.setAttribute("fill", `url(#${id}-dots)`);
      area.setAttribute(
        "d",
        `${path}L${points.at(-1).x},${frame.bottom}H${points[0].x}Z`,
      );
      const last = svg.querySelector(".chart-point");
      last.setAttribute("cx", points.at(-1).x);
      last.setAttribute("cy", points.at(-1).y);
      const latest = svg.querySelector(".chart-latest");
      latest.toggleAttribute("hidden", !full);
      latest.setAttribute("x1", points.at(-1).x);
      latest.setAttribute("x2", points.at(-1).x);
      for (const line of [latest, crosshair]) {
        line.setAttribute("y1", frame.top);
        line.setAttribute("y2", frame.bottom);
      }
      const grid = svg.querySelector(".chart-grid");
      const labels = svg.querySelector(".chart-ticks");
      grid.replaceChildren();
      labels.replaceChildren();
      if (full) {
        for (const value of ticks) {
          const y = yFor(value);
          grid.append(node("path", { d: `M${left},${y}H${frame.right}` }));
          labels.append(
            node(
              "text",
              {
                class: "chart-tick",
                x: left - 8,
                y,
                dy: "0.355em",
                "text-anchor": "end",
              },
              axisValue(value),
            ),
          );
        }
        labels.append(
          node("line", {
            class: "chart-axis-line",
            x1: left,
            x2: frame.right,
            y1: frame.bottom,
            y2: frame.bottom,
          }),
        );
        for (const tick of calendarTicks(
          shown.map((point) => point.date),
          plotWidth,
        )) {
          const x = points[tick.index].x;
          labels.append(
            node("line", {
              class: "chart-axis-line",
              x1: x,
              x2: x,
              y1: frame.bottom,
              y2: frame.bottom + 6,
            }),
          );
          const label = node("text", {
            class: "chart-tick",
            x,
            y: frame.bottom + 8,
            dy: "0.71em",
            "text-anchor": tick.anchor,
          });
          label.append(node("tspan", { x }, tick.label));
          if (tick.year)
            label.append(node("tspan", { x, dy: "1.5em" }, tick.year));
          labels.append(label);
        }
      }
      const funding = svg.querySelector(".chart-funding");
      funding.replaceChildren();
      shown.forEach((observation, index) => {
        for (const event of observation.events ?? []) {
          const point = points[index];
          const radius = event.kind === "opening" ? 2.5 : 4;
          const group = node("g", {
            class: "funding-marker",
            "data-kind": event.kind,
          });
          group.append(
            node("circle", { cx: point.x, cy: point.y, r: radius + 2.5 }),
            node("circle", { cx: point.x, cy: point.y, r: radius }),
          );
          funding.append(group);
        }
      });
      // Size once across every day/event so moving the cursor cannot resize the tip.
      const eventLabels = shown.flatMap((point) =>
        (point.events ?? []).map(
          (event) =>
            `${event.kind === "opening" ? "期初本金" : "入金"} ${readMoney(event.value, event.kind === "deposit")} ${event.currency}`,
        ),
      );
      const { format, unit, label } = presentation();
      const comparisonLabels = benchmarkSeries.length
        ? [{ label, values }, ...benchmarkSeries].flatMap(({ label, values }) =>
            values.map((value) => `${label} ${format(value)}${unit}`),
          )
        : [];
      tooltip.style.minWidth = `${Math.ceil(
        Math.max(
          measure(dateLabel(shown[0].date), "Geist Mono") + 19 * 0.96,
          ...[...eventLabels, ...comparisonLabels].map(
            (text) => measure(text, "Geist Mono") + text.length * 0.96 + 8,
          ),
          ...values.map(
            (value) => measure(format(value)) + measure(unit, "Geist Mono") + 8,
          ),
        ),
      ) + 26}px`;
    }
    new ResizeObserver(draw).observe(chart);
    document.fonts.ready.then(draw);
    return {
      reset,
      refresh() {
        const index = inspected;
        draw();
        if (index !== null) inspect(index);
      },
      draw(series, comparisons = []) {
        shown = series;
        benchmarkSeries = comparisons;
        draw();
      },
    };
  }
  const overviewChart = createChart(
    preview.querySelector("#overview-chart"),
    () => ({
      format: (value) => readMoney(value * rates[state.currency]),
      unit: state.currency,
    }),
  );
  const bookChart = createChart(preview.querySelector("#book-chart"), () => ({
    format: (value) => readMoney(value),
    unit: state.bookCurve === "return" ? "%" : books[state.book].currency,
    label:
      state.bookCurve === "return" ? `我的${books[state.book].name}收益率` : undefined,
  }));

  const selectedSeries = (series, scope) => {
    const preset = scope === "books" ? state.bookRange : state.range;
    const range = state.customRanges[scope];
    return preset === "custom" && range
      ? series.filter(
          (point) => point.date >= range.start && point.date <= range.end,
        )
      : inRange(series, preset);
  };
  function drawChart() {
    const shown = selectedSeries(observations, "overview");
    overviewChart.draw(shown);
    preview.querySelector("#chart-first").textContent = dayLabel(shown[0].date);
    preview.querySelector("#chart-middle").textContent = dayLabel(
      shown[Math.floor(shown.length / 2)].date,
    );
    preview.querySelector("#chart-last").textContent = dayLabel(
      shown.at(-1).date,
    );
    preview.querySelector("#chart-period").textContent =
      `${dayLabel(shown[0].date)} — ${dayLabel(shown.at(-1).date)}`;
  }

  function renderBook() {
    const book = books[state.book];
    const shown = selectedSeries(book.observations, "books");
    const start = shown[0];
    const cumulative = state.bookRange === "all";
    const metrics = bookPerformance(book, start, shown.at(-1), cumulative);
    const singleDay = !cumulative && shown.length === 1;
    const showReturn = state.bookCurve === "return";
    const comparisons =
      showReturn && !singleDay
        ? demoBenchmarks
            .filter(({ id }) => state.benchmarks.has(id))
            .map(({ id, label, closes }) => {
              const baselineClose = closes.get(start.date);
              return {
                id,
                label,
                values: shown.map(
                  ({ date }) => (closes.get(date) / baselineClose - 1) * 100,
                ),
              };
            })
        : [];
    if (singleDay) {
      metrics.profit = null;
      metrics.return = null;
    }
    const labels = cumulative
      ? ["资产总额", "累计净投入", "累计收益", "累计收益率"]
      : ["期末资产", "区间净流入", "区间收益", "区间收益率"];
    preview
      .querySelectorAll("[data-metric-label]")
      .forEach((element, index) => {
        element.textContent = labels[index];
      });
    for (const [key, value] of Object.entries(metrics)) {
      const element = preview.querySelector(`#ledger-${key}`);
      element.dataset.value = value;
      element.dataset.native = key === "return" ? "%" : book.currency;
      element.dataset.unavailable = String(value === null);
      element.classList.toggle("is-unavailable", value === null);
      element.nextElementSibling.hidden = value === null;
    }
    preview.querySelectorAll("[data-book-currency]").forEach((element) => {
      element.textContent = book.currency;
    });
    preview.querySelector("#ledger-summary-title").textContent = cumulative
      ? "累计表现"
      : "区间表现";
    preview.querySelector("#ledger-period").textContent = cumulative
      ? "截至 2026-11-05"
      : `${start.date} 至 ${shown.at(-1).date}`;
    const title = !showReturn
      ? "总资产趋势"
      : cumulative
        ? "累计收益率走势"
        : "区间收益率走势";
    preview.querySelector("#book-chart-title").textContent = title;
    const chart = preview.querySelector("#book-chart");
    chart
      .querySelector("svg")
      .setAttribute(
        "aria-label",
        `虚构${book.name}${title}，按左右方向键查看每日数值`,
      );
    chart.hidden = singleDay && showReturn;
    preview.querySelector("#book-chart-events").hidden =
      chart.hidden || !shown.some((point) => point.date === "2026-09-18");
    preview.querySelector("#book-chart-note").hidden = !singleDay;
    preview.querySelector("#book-benchmark").hidden = !showReturn || singleDay;
    bookChart.draw(
      shown.map((point) => ({
        date: point.date,
        events:
          point.date === dates[0]
            ? [
                {
                  kind: "opening",
                  value: book.records[0],
                  currency: book.currency,
                },
              ]
            : point.date === "2026-09-18"
              ? [
                  {
                    kind: "deposit",
                    value: book.records[1],
                    currency: book.currency,
                  },
                ]
              : [],
        value:
          showReturn
            ? bookPerformance(book, start, point, cumulative).return
            : point.value,
      })),
      comparisons,
    );
    preview.querySelector("#benchmark-book").textContent =
      `我的${book.name}收益率`;
    renderRecords();
    updateMoney();
  }

  function renderRecords() {
    const book = books[state.book];
    const funds = [
      {
        date: dates[0],
        label: "期初本金",
        basis: "手动记录",
        value: book.records[0],
      },
      {
        date: "2026-09-18",
        label: "入金",
        basis: "手动记录",
        value: book.records[1],
      },
    ];
    const valuations = book.observations.slice(-3).map((point) => ({
      ...point,
      label: "资产金额",
      basis: book === books.cn ? "手动资产金额" : "自动汇总",
    }));
    const rows = (
      state.recordFilter === "funds"
        ? funds
        : state.recordFilter === "valuations"
          ? valuations
          : [...funds, ...valuations]
    ).toSorted((a, b) => b.date.localeCompare(a.date));
    const list = preview.querySelector("#book-records");
    list.replaceChildren(
      ...rows.map((record) => {
        const row = document.createElement("li");
        const identity = document.createElement("span");
        const day = document.createElement("time");
        day.dateTime = record.date;
        day.textContent = record.date;
        const label = document.createElement("span");
        label.textContent = record.label;
        const basis = document.createElement("small");
        basis.textContent = record.basis;
        label.append(basis);
        identity.append(day, label);
        const amount = document.createElement("div");
        amount.className = "record-amount";
        const money = document.createElement("strong");
        money.className = "money";
        money.dataset.value = record.value;
        money.dataset.native = book.currency;
        const unit = document.createElement("span");
        unit.className = "record-unit";
        unit.textContent = book.currency;
        amount.append(money, " ", unit);
        if (record.label === "入金") {
          const running = document.createElement("small");
          running.className = "record-total";
          const totalMoney = document.createElement("span");
          totalMoney.className = "money";
          totalMoney.dataset.value = book.investment;
          totalMoney.dataset.native = book.currency;
          running.append("累计净投入 ", totalMoney, ` ${book.currency}`);
          amount.append(running);
        }
        row.append(identity, amount);
        return row;
      }),
    );
    preview.querySelector(
      "#book-record-view .preview-explanation",
    ).textContent =
      "仅展示部分虚构记录；原币种记账，出入金与资产估值分开保存。";
  }

  function showView(view) {
    preview.querySelector("#demo-title").textContent = {
      overview: "总览",
      assets: "资产",
      books: "投资账本",
    }[view];
    preview.querySelector(".currency-picker").hidden = view !== "overview";
    overviewChart.reset();
    bookChart.reset();
  }

  const bookPicker = preview.querySelector("#book-picker");
  const bookView = preview.querySelector("#book-view");

  function selectBook(id) {
    const book = books[id];
    if (!book) return;
    state.book = id;
    renderBook();
    announce(`正在展示${book.name}虚构账本，原币种 ${book.currency}。`);
  }

  function selectBookView(view) {
    preview.querySelector("#book-performance").hidden = view !== "performance";
    preview.querySelector("#book-record-view").hidden = view !== "records";
    bookChart.reset();
  }

  tabs.addEventListener("valuechange", ({ detail }) => showView(detail.value));
  const narrow = matchMedia("(max-width: 639px)");
  const updateOrientation = () =>
    tabs.setAttribute("orientation", narrow.matches ? "horizontal" : "vertical");
  narrow.addEventListener("change", updateOrientation);
  updateOrientation();

  preview.querySelector("#demo-currency").addEventListener("valuechange", ({ detail }) => {
    if (!(detail.value in rates)) return;
    state.currency = detail.value;
    updateMoney();
    announce(
      `总览按固定演示汇率换算为 ${state.currency}，账本与持仓保留原币种。`,
    );
  });
  const privacy = preview.querySelector("#privacy-toggle");
  privacy.addEventListener("pressedchange", ({ detail }) => {
    state.private = detail.value;
    privacy
      .querySelector("use")
      .setAttribute("href", state.private ? "#i-eye-off" : "#i-eye");
    renderBook();
    announce(
      state.private
        ? "演示金额与收益率已遮罩，走势、日期和记录仍可查看。"
        : "演示金额已显示。",
    );
  });

  bookPicker.addEventListener("valuechange", ({ detail }) => selectBook(detail.value));
  bookView.addEventListener("valuechange", ({ detail }) => selectBookView(detail.value));
  preview.querySelectorAll("[data-open-book]").forEach((button) => {
    button.addEventListener("action", () => {
      bookView.value = "performance";
      selectBookView(bookView.value);
      bookPicker.value = button.dataset.openBook;
      selectBook(bookPicker.value);
      tabs.api.select("books");
      tabs.api.focus();
    });
  });
  for (const [selector, key] of [
    ["#book-curve", "bookCurve"],
    ["#record-filter", "recordFilter"],
  ]) {
    preview.querySelector(selector).addEventListener("valuechange", ({ detail }) => {
      state[key] = detail.value;
      renderBook();
    });
  }

  const rangeControls = {
    overview: {
      key: "range",
      presets: preview.querySelector("#overview-range"),
      trigger: preview.querySelector("#overview-custom-range"),
      observations: () => observations,
      render: drawChart,
    },
    books: {
      key: "bookRange",
      presets: preview.querySelector("#book-range"),
      trigger: preview.querySelector("#books-custom-range"),
      observations: () => books[state.book].observations,
      render: renderBook,
    },
  };

  function selectRange(scope, value) {
    const { key, presets, trigger, observations, render } = rangeControls[scope];
    const custom = value === "custom";
    state[key] = value;
    if (custom) {
      presets.value = null;
      trigger.setAttribute("aria-description", "已应用");
    } else {
      trigger.removeAttribute("aria-description");
    }
    trigger.toggleAttribute("data-active", custom);
    render();
    const shown = selectedSeries(observations(), scope);
    announce(`展示 ${shown[0].date} 至 ${shown.at(-1).date} 的虚构走势。`);
  }

  for (const [scope, { presets }] of Object.entries(rangeControls)) {
    presets.addEventListener("valuechange", ({ detail }) => selectRange(scope, detail.value));
  }

  const dialog = document.querySelector("#demo-range-dialog");
  const startField = document.querySelector("#demo-range-start");
  const endField = document.querySelector("#demo-range-end");
  const rangeError = document.querySelector("#range-error");
  let rangeScope;
  dialog.addEventListener("openchange", ({ detail }) => {
    if (!detail.value) return;
    rangeScope =
      dialog.api.getPayload() ?? (tabs.value === "books" ? "books" : "overview");
    const shown = selectedSeries(
      rangeControls[rangeScope].observations(),
      rangeScope,
    );
    startField.value = shown[0].date;
    endField.value = shown.at(-1).date;
    startField.max = endField.value;
    endField.min = startField.value;
    rangeError.textContent = "";
  });
  startField.addEventListener("input", () => {
    endField.min = startField.value;
    rangeError.textContent = "";
  });
  endField.addEventListener("input", () => {
    startField.max = endField.value;
    rangeError.textContent = "";
  });
  dialog.querySelector("form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (
      !startField.value ||
      !endField.value ||
      startField.value > endField.value ||
      startField.value < dates[0] ||
      endField.value > dates.at(-1)
    ) {
      rangeError.textContent = "请选择演示范围内的有效起止日期。";
      return;
    }
    state.customRanges[rangeScope] = {
      start: startField.value,
      end: endField.value,
    };
    selectRange(rangeScope, "custom");
    dialog.api.close();
  });
  preview.querySelectorAll("[data-benchmark]").forEach((toggle) => {
    toggle.addEventListener("pressedchange", ({ detail }) => {
      const symbol = toggle.dataset.benchmark;
      if (detail.value) state.benchmarks.add(symbol);
      else state.benchmarks.delete(symbol);
      renderBook();
    });
  });
  renderBook();
  drawChart();
  document.fonts.ready.then(updateMoney);
  preview.querySelectorAll("[disabled]").forEach((element) => {
    element.removeAttribute("disabled");
  });
})();
