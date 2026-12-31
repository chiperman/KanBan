// 单独运行 node scripts/check-trend-funding.mjs。使用 Playwright Chromium 和内存模拟数据，不启动应用服务。
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";
import { build } from "esbuild";

const { outputFiles } = await build({
  bundle: true, write: false, minify: true, jsx: "automatic",
  define: { "process.env": "{}", "process.env.NODE_ENV": JSON.stringify("production") },
  stdin: {
    resolveDir: process.cwd(), loader: "jsx",
    contents: `
      import { createRoot } from "react-dom/client";
      import { flushSync } from "react-dom";
      import { AssetTrendChart } from "@/ui/asset-trend-chart";
      import { TREND_CHART_ANIMATION_DURATION } from "@/ui/asset-trend/shared";

      const root = createRoot(document.querySelector("main"));
      const points = [0, 2, -1, null, 3, 1, 4].map((amount, i) => ({
        day: "2026-12-0" + (i + 1), amount: amount === null ? null : String(amount),
        observed: amount !== null, status: amount === null ? "incomplete" : "complete",
        events: i % 2 ? [{ kind: i === 1 ? "deposit" : "withdrawal", amount: "10", currency: "USD" }] : [],
      }));
      const comparison = {
        reason: null, baselineDay: points[0].day,
        points: points.map(({ day, amount }, i) => ({
          day, assets: amount === null ? null : String(Number(amount) / 100),
          ".SPX.US": String(i / 40), ".NDX.US": String(i / 3),
        })),
      };
      // 双指数起算日后移，首个资金日不再覆盖，缺估值日仍在曲线内。
      const later = {
        ...comparison, baselineDay: points[2].day,
        points: comparison.points.slice(2).map((point, i) => i ? point : { ...point, assets: "0" }),
      };
      window.duration = TREND_CHART_ANIMATION_DURATION;
      window.draw = (enabledSymbols, loading = false) => flushSync(() => root.render(
        <AssetTrendChart ariaLabel="收益率走势" points={points} currentDay={points.at(-1).day}
          currency="%" formatAmount={String} showLineGlow={false} variant="source"
          benchmark={{ assetScopeLabel: "美股", returnComparison: true, enabledSymbols,
            comparison: loading ? null : enabledSymbols.length === 2 ? later : comparison }} />
      ));
      const yearBoundary = Array.from({ length: 62 }, (_, index) => {
        const day = new Date(Date.UTC(2026, 11, index + 1)).toISOString().slice(0, 10);
        const event = kind => ({ kind, currency: "USD", amount: "10" });
        return { day, amount: index === 30 ? null : String(index), observed: index !== 30, status: "complete",
          events: index === 28 ? [event("deposit")] : index === 29 ? [event("withdrawal")] :
            index === 30 ? [event("deposit"), event("withdrawal")] : undefined };
      });
      window.drawFunding = (offset = 0) => flushSync(() => root.render(
        <AssetTrendChart ariaLabel="收益率走势" points={yearBoundary.slice(offset)} currentDay="2027-01-31"
          currency="%" formatAmount={String} fundingOnAxis
          onSelectFunding={day => { window.selectedFunding = day; }} />
      ));
      window.draw([]);
    `,
  },
});

const browser = await chromium.launch();
try {
  for (const reducedMotion of ["no-preference", "reduce"]) {
    const page = await browser.newPage({ reducedMotion });
    const pageErrors = [];
    page.on("pageerror", error => pageErrors.push(error.message));

    await page.setContent("<main></main>");
    for (const name of ["base", "asset-surfaces"]) {
      await page.addStyleTag({ path: `src/app/product-layout/${name}.css` });
    }
    await page.addScriptTag({ content: outputFiles[0].text });
    const result = await page.evaluate(async () => {
      const markers = () => [...document.querySelectorAll(".recharts-reference-dot circle:nth-child(2)")];
      const previous = markers();
      const widths = new Set();
      const heights = new Set();
      let frames = 0;
      function sample(later) {
        const axis = document.querySelector(".recharts-xAxis > line");
        const path = document.querySelector(".recharts-line-curve");
        const left = axis.x1.baseVal.value;
        const width = axis.x2.baseVal.value - left;
        widths.add(width);
        const dots = markers();
        if (dots.length !== (later ? 2 : 3)) throw Error(`第 ${frames} 帧有 ${dots.length} 个标记`);
        if (later) previous[0] = null;
        dots.forEach((dot, slot) => {
          const i = later ? slot + 1 : slot;
          if ((previous[i] && dot !== previous[i]) || !dot.checkVisibility({ opacityProperty: true, visibilityProperty: true })) {
            throw Error(`第 ${frames} 帧标记 ${i} 被重建或隐藏`);
          }
          previous[i] = dot;
          const x = left + width * (2 * i + 1) / 6;
          let low = 0, high = path.getTotalLength();
          for (let j = 0; j < 24; j++) {
            const mid = (low + high) / 2;
            if (path.getPointAtLength(mid).x < x) low = mid;
            else high = mid;
          }
          const y = path.getPointAtLength(low).y;
          if (Math.abs(dot.cx.baseVal.value - x) > 0.01 || Math.abs(dot.cy.baseVal.value - y) > 0.1) {
            throw Error(`第 ${frames} 帧标记 ${i} 偏离日期或收益曲线`);
          }
        });
        heights.add(dots[0].cy.baseVal.value);
        frames++;
      }
      const sp = ".SPX.US", ndx = ".NDX.US";
      for (const [symbols, wait, loading] of [
        [[sp], 100, true], [[sp], window.duration + 80], [[sp, ndx], 100], [[ndx], 80], [[], window.duration + 80],
      ]) {
        window.draw(symbols, loading);
        const end = performance.now() + wait;
        do {
          await new Promise(requestAnimationFrame);
          sample(symbols.length === 2);
        } while (performance.now() < end);
      }
      return { frames, widths: widths.size, heights: heights.size };
    });
    assert.ok(result.widths > 1, "应触发纵轴留宽变化");
    if (reducedMotion === "no-preference") assert.ok(result.heights > 4, "应采到动画中间帧");
    assert.deepEqual(pageErrors, []);
    console.log(reducedMotion, result);
    await page.close();
  }

  const narrow = await browser.newPage({ viewport: { width: 390, height: 760 }, timezoneId: "America/Los_Angeles" });
  await narrow.setContent("<main></main>");
  for (const name of ["base", "asset-surfaces"]) {
    await narrow.addStyleTag({ path: `src/app/product-layout/${name}.css` });
  }
  await narrow.addScriptTag({ content: outputFiles[0].text });
  await narrow.evaluate(() => window.drawFunding());
  const marks = narrow.locator("[data-funding-day]");
  const dense = narrow.getByRole("button", { name: "2026-12-29 至 2026-12-31，3 个资金日" });
  await dense.click();
  await narrow.getByRole("dialog", { name: "区间出入金" }).getByRole("button", { name: "2026-12-31 同日出入金" }).click();
  assert.equal(await narrow.evaluate(() => window.selectedFunding), "2026-12-31");
  const pixels = await marks.evaluateAll(groups => groups.map(group => {
    const axis = document.querySelector(".recharts-xAxis > line");
    const index = Number(group.dataset.fundingDay.slice(-2)) - 1;
    const expected = axis.x1.baseVal.value + (axis.x2.baseVal.value - axis.x1.baseVal.value) * index / 61;
    return Math.abs(Number(group.querySelector("line").getAttribute("x1")) - expected);
  }));
  assert.equal(pixels.length, 3);
  assert.ok(pixels.every(error => error < 0.01), "密集资金日必须保留真实横轴坐标");
  await narrow.evaluate(() => window.drawFunding(27));
  assert.equal(await marks.count(), 3, "缩放后不丢失缺值日的资金标记");
  await narrow.close();
  console.log("跨年、缺值、密集日期轴及逐日命中通过");
} finally {
  await browser.close();
}
