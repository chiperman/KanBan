"use strict";

function positionDemoTooltip(element, x, y, width, height) {
  function offset(at, size, limit) {
    const gap = 10;
    const near = at + gap;
    return Math.max(0, Math.min(limit - size, near + size <= limit ? near : at - size - gap));
  }
  element.style.left = offset(x, element.offsetWidth, width) + "px";
  element.style.top = offset(y, element.offsetHeight, height) + "px";
}

// Shared SVG renderer for the standalone, offline preview.
const createDemoChart = (() => {
  const dayLabel = (date) => date.slice(5).replace("-", ".");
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

  function createChart(chart, { presentation, announce, selectDay, selectRange }) {
    chart.append(document.querySelector("#demo-chart").content.cloneNode(true));
    const svg = chart.querySelector("svg");
    svg.setAttribute(
      "aria-label",
      `${chart.getAttribute("aria-label")}，按左右方向键查看每日读数${selectDay ? "，按回车查看当天分布" : ""}`,
    );
    const tooltip = chart.querySelector(".chart-tooltip");
    const mainLine = svg.querySelector(".chart-line");
    const benchmarkTooltip = tooltip.querySelector(".tooltip-benchmarks");
    const benchmarkLayer = svg.querySelector(".chart-benchmarks");
    const marker = chart.querySelector(".chart-active");
    const crosshair = chart.querySelector(".chart-crosshair");
    const axisLeft = chart.id === "book-chart";
    const namespace = "http://www.w3.org/2000/svg";
    const textMeasure = document.createElement("canvas").getContext("2d");
    const id = chart.id;
    let shown = [];
    let benchmarkSeries = [];
    let points = [];
    let inspected = null;
    let dragStart = null;
    let needsLayout = true;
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
    const measure = (text, font = "Geist Mono") => {
      textMeasure.font = `500 12px "${font}"`;
      return textMeasure.measureText(text).width;
    };
    const rawAxisValue = (value) => {
      const { unit, number } = presentation();
      return number(value) + (unit === "%" ? "%" : "");
    };
    const axisValue = (value) => presentation().masked ? "••••••" : rawAxisValue(value);
    const dateLabel = (date) =>
      `${date.slice(0, 4)} 年 ${date.slice(5, 7)} 月 ${date.slice(8)} 日`;
    const selection = node("rect", { class: "chart-selection", hidden: "" });
    mainLine.before(selection);
    const snapshot = node("circle", { class: "chart-point chart-snapshot", r: 5, hidden: "" });
    svg.append(snapshot);

    function reset() {
      inspected = null;
      dragStart = null;
      selection.setAttribute("hidden", "");
      tooltip.hidden = true;
      crosshair.setAttribute("hidden", "");
      marker.setAttribute("hidden", "");
    }
    function inspect(index, keyboard = false, pointerX = null, pointerY = null) {
      if (!points.length || !shown.length || chart.hidden) return;
      inspected = Math.max(0, Math.min(shown.length - 1, index));
      const point = points[inspected];
      const observation = shown[inspected];
      if (dragStart != null) {
        const startX = points[dragStart].x;
        selection.setAttribute("x", Math.min(startX, point.x));
        selection.setAttribute("y", frame.top);
        selection.setAttribute("width", Math.abs(point.x - startX));
        selection.setAttribute("height", frame.bottom - frame.top);
        selection.removeAttribute("hidden");
      }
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
        const label = document.createElement("span");
        label.textContent = `${event.kind} ${presentation().format(event.value)}`;
        const eventUnit = document.createElement("span");
        eventUnit.textContent = event.currency;
        row.append(label, eventUnit);
        tooltip.append(row);
      }
      tooltip.hidden = false;
      positionDemoTooltip(tooltip, pointerX ?? point.x, pointerY ?? point.y, frame.width, frame.height);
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
      if (!shown.length || !points.length) return;
      const bounds = svg.getBoundingClientRect();
      const x = ((event.clientX - bounds.left) / bounds.width) * frame.width;
      const y = ((event.clientY - bounds.top) / bounds.height) * frame.height;
      if (dragStart == null && (x < frame.left - 6 || x > frame.right + 6 ||
          y < frame.top - 6 || y > frame.bottom + 6)) return reset();
      const index = Math.round(((x - frame.left) / (frame.right - frame.left)) * (shown.length - 1));
      inspect(index, false, x, y);
    }
    svg.addEventListener("pointermove", trackPointer);
    svg.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || !event.isPrimary) return;
      trackPointer(event);
      if (inspected === null) return;
      dragStart = inspected;
      svg.setPointerCapture(event.pointerId);
    });
    svg.addEventListener("pointerup", (event) => {
      if (dragStart == null || !event.isPrimary) return;
      trackPointer(event);
      const start = shown[dragStart];
      const end = shown[inspected];
      dragStart = null;
      selection.setAttribute("hidden", "");
      if (start !== end) {
        selectRange(Math.min(start.day, end.day), Math.max(start.day, end.day));
      } else if (selectDay) selectDay(end.day);
    });
    svg.addEventListener("pointerleave", (event) => {
      if (dragStart == null && event.pointerType !== "touch") reset();
    });
    for (const event of ["pointercancel", "blur"]) svg.addEventListener(event, reset);
    svg.addEventListener("keydown", (event) => {
      const selected = shown.findIndex((point) => point.day === presentation().selected);
      const current = inspected ?? (selected < 0 ? shown.length - 1 : selected);
      if (selectDay && ["Enter", " "].includes(event.key)) {
        event.preventDefault();
        return selectDay(shown[current].day);
      }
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
            : current + (event.key === "ArrowLeft" ? -1 : 1),
        true,
      );
    });
    function draw() {
      const width = chart.clientWidth;
      const height = chart.clientHeight;
      if (!shown.length || !width || !height) return;
      if (!needsLayout && width === frame.width && height === frame.height) return;
      needsLayout = false;
      reset();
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
      const axis = Math.ceil(Math.max(
        measure("••••••"),
        ...ticks.map((value) => measure(rawAxisValue(value))),
      )) + 16;
      const left = axisLeft ? axis : 10;
      frame = {
        left,
        right: width - (axisLeft ? 10 : axis),
        top: 12,
        bottom: height - 46,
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
      const pathFor = presentation().linear
        ? items => "M" + items.map(({ x, y }) => x + "," + y).join("L")
        : curve;
      points = coordinates(values);
      benchmarkLayer?.replaceChildren(
        ...benchmarkSeries.map(({ id, values }) =>
          node("path", {
            class: `chart-line chart-benchmark benchmark--${id}`,
            d: pathFor(coordinates(values)),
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
      svg.querySelector("defs").replaceChildren(pattern);
      const path = pathFor(points);
      mainLine.setAttribute("d", path);
      const area = svg.querySelector(".chart-area");
      area.setAttribute("fill", `url(#${id}-dots)`);
      area.setAttribute(
        "d",
        `${path}L${points.at(-1).x},${frame.bottom}H${points[0].x}Z`,
      );
      const last = svg.querySelector(".chart-point");
      last.setAttribute("cx", points.at(-1).x);
      last.setAttribute("cy", points.at(-1).y);
      const selected = points[shown.findIndex((point) => point.day === presentation().selected)];
      snapshot.toggleAttribute("hidden", !selected);
      if (selected) {
        snapshot.setAttribute("cx", selected.x);
        snapshot.setAttribute("cy", selected.y);
      }
      crosshair.setAttribute("y1", frame.top);
      crosshair.setAttribute("y2", frame.bottom);
      const grid = svg.querySelector(".chart-grid");
      const labels = svg.querySelector(".chart-ticks");
      grid.replaceChildren();
      labels.replaceChildren();
      for (const value of ticks) {
        const y = yFor(value);
        grid.append(node("path", { d: `M${left},${y}H${frame.right}` }));
        labels.append(
          node(
            "text",
            {
              class: "chart-tick",
              x: axisLeft ? left - 8 : frame.right + 8,
              y,
              dy: "0.355em",
              "text-anchor": axisLeft ? "end" : "start",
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
      const funding = svg.querySelector(".chart-funding");
      funding.replaceChildren();
      shown.forEach((observation, index) => {
        for (const event of observation.events ?? []) {
          const point = points[index];
          const radius = 3;
          const group = node("g", {
            class: "funding-marker",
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
            `${event.kind} ${presentation().format(event.value)} ${event.currency}`,
        ),
      );
      const { format, unit, label } = presentation();
      const comparisonLabels = benchmarkSeries.length
        ? [{ label, values }, ...benchmarkSeries].flatMap(({ label, values }) =>
            values.map((value) => `${label} ${format(value)}${unit}`),
          )
        : [];
      const contentWidth = Math.ceil(
        Math.max(
          measure(dateLabel(shown[0].date), "Geist Mono") + 19 * 0.96,
          ...[...eventLabels, ...comparisonLabels].map(
            (text) => measure(text, "Geist Mono") + text.length * 0.96 + 8,
          ),
          ...values.map(
            (value) => measure(format(value)) + measure(unit, "Geist Mono") + 8,
          ),
        ),
      ) + 26;
      tooltip.style.minWidth = `${Math.min(width, contentWidth)}px`;
    }
    new ResizeObserver(draw).observe(chart);
    document.fonts.ready.then(() => {
      needsLayout = true;
      draw();
    });
    return {
      reset,
      layout: draw,
      draw(series, comparisons = []) {
        reset();
        // A hidden tab has no layout for draw(). Drop its old axis immediately
        // so a privacy or currency change also applies before it becomes visible.
        svg.querySelector(".chart-ticks").replaceChildren();
        tooltip.querySelector(".tooltip-value").replaceChildren();
        benchmarkTooltip.replaceChildren();
        tooltip.querySelectorAll(".tooltip-event").forEach((row) => row.remove());
        shown = series;
        benchmarkSeries = comparisons;
        needsLayout = true;
        draw();
      },
    };
  }
  return createChart;
})();
