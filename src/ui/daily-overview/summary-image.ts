import { decimalCompare } from "@/domain/decimal";
import { currencySymbols, formatAssetAmount } from "../asset-price-display";
import { profitDirection, type ProfitColorScheme } from "../profit-color-scheme";
import { changePercent } from "./presentation";
import type { Sample, Summary } from "./summary-model";

const width = 384;
const ink = "#202020";
const muted = "#646464";
const font = (size: number, weight = 400) => weight + " " + size + 'px Geist, "PingFang SC", system-ui, sans-serif';

function drawTrend(ctx: CanvasRenderingContext2D, points: Sample[], color: string) {
  if (points.length < 2) return;
  const amounts = points.map(point => Number(point.amount));
  const min = Math.min(...amounts), max = Math.max(...amounts);
  const first = points[0].time, span = points[points.length - 1].time - first;
  const path = new Path2D();
  const fill = new Path2D();
  const coords = points.map(({ time }, i) => ({
    x: 24 + (time - first) / span * 336,
    y: max === min ? 209 : 231 - (amounts[i] - min) / (max - min) * 44,
    start: !i || time - points[i - 1].time > 86_400_000,
  }));
  ctx.save();
  ctx.lineWidth = 1.8;
  ctx.lineJoin = "round";
  ctx.strokeStyle = ink;
  coords.forEach(({ x, y, start }, i) => {
    if (start) {
      path.moveTo(x, y);
      fill.moveTo(x, 250);
    } else path.lineTo(x, y);
    fill.lineTo(x, y);
    const last = i === coords.length - 1;
    if (last || coords[i + 1].start) fill.lineTo(x, 250);
    if (last || start || coords[i + 1].start) {
      ctx.beginPath();
      ctx.arc(x, y, last ? 4 : 2.5, 0, 2 * Math.PI);
      ctx.fillStyle = last ? color : ink;
      ctx.fill();
    }
  });
  ctx.stroke(path);
  ctx.clip(fill);
  ctx.fillStyle = muted;
  for (let top = 187; top < 250; top += 4) {
    ctx.globalAlpha = (250 - top) / 100;
    for (let x = 24; x <= 360; x += 4) ctx.fillRect(x, top, 1, 1);
  }
  ctx.restore();
}

export async function summaryImage(summary: Summary, hidden: boolean, demo: boolean, scheme: ProfitColorScheme) {
  const { currency, comparison, change, rows, day, points } = summary;
  const money = (value: string, signed = false) => {
    const sign = value.startsWith("-") ? "−" : signed && decimalCompare(value, "0") > 0 ? "+" : "";
    return sign + currencySymbols[currency] + formatAssetAmount(value.replace(/^-/, "")).replace(/\.00$/, "");
  };
  const rate = (row?: { delta: string; prior: string } | null) => row && changePercent(row.delta, row.prior);
  const color = (delta?: string) => {
    const direction = delta && profitDirection(delta);
    if (!direction || direction === "neutral") return ink;
    return (direction === "positive") === (scheme === "red-up") ? "#ce2c31" : "#1e7951";
  };
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas");
  await Promise.all([document.fonts.load(font(16)), document.fonts.load(font(16, 600))]);
  const lines = rows.map(row => {
    const balance = hidden ? "" : money(row.amount);
    const delta = hidden ? rate(row.change) ?? "—" : row.change ? money(row.change.delta, true) : "—";
    ctx.font = font(14);
    const stacked = !hidden && ctx.measureText(balance).width + ctx.measureText(delta).width > 210;
    const limit = stacked ? 336 : hidden ? 220 : 106;
    const labels: string[] = [];
    let label = "";
    for (const part of row.label.match(/（[^）]{1,6}）|[a-zA-Z0-9]{1,12}|./gu) ?? []) {
      if (label && ctx.measureText(label + part).width > limit) {
        labels.push(label);
        label = "";
      }
      label += label ? part : part.trimStart();
    }
    labels.push(label);
    return { balance, delta, labels, stacked, limit, tone: color(hidden && delta === "—" ? undefined : row.change?.delta),
      height: 36 + (labels.length - 1) * 20 + (stacked ? 22 : 0) };
  });
  const omittedHeight = points.length < 2 ? 80 : 0;
  const height = Math.max(480, 358 + lines.reduce((n, row) => n + row.height, 0)) - omittedHeight;
  const scale = Math.min(3, 8192 / height);
  if (scale < 1) throw new Error("size");
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  ctx.scale(scale, scale);
  ctx.fillStyle = "#fcfcfc";
  ctx.fillRect(0, 0, width, height);
  const text = (value: string, x: number, y: number, size: number, weight = 400, fill = ink, right = false, limit = 336) => {
    ctx.font = font(size, weight);
    ctx.fillStyle = fill;
    ctx.textAlign = right ? "right" : "left";
    ctx.fillText(value, x, y, limit);
  };
  ctx.fillStyle = ink;
  for (const index of [0, 3, 4, 6, 8, 9, 12, 14, 16, 19]) {
    ctx.fillRect(24 + index % 4 * 4, 25 + Math.floor(index / 4) * 4, 3, 3);
  }
  text("KanBan", 46, 41, 17, 600);
  text(day.replaceAll("-", "."), 360, 40, 14, 400, muted, true);
  text(hidden ? "总资产变化率" : "总资产", 24, 84, 14, 400, muted);
  text(hidden ? rate(change) ?? "暂不可比" : money(summary.amount), 24, 131, 40, 600);
  const reference = comparison ?? summary.reason ?? "";
  const caption = !hidden && change ? [reference, money(change.delta, true), rate(change)].filter(Boolean).join("  ") : reference;
  text(caption, 24, 161, 14, 400, ink, false, 218);
  text(summary.trendLabel, 360, 161, 12, 400, muted, true);
  drawTrend(ctx, points, color(change?.delta));
  ctx.translate(0, -omittedHeight);
  text("账户", 24, 278, 12, 400, muted);
  if (!hidden) text("余额", 242, 278, 12, 400, muted, true);
  text(hidden ? "变化率" : "资产变化", 360, 278, 12, 400, muted, true);
  ctx.fillStyle = "#d9d9d9";
  ctx.fillRect(24, 290, 336, 1);
  let y = 296;
  for (const row of lines) {
    row.labels.forEach((label, i) => text(label, 24, y + 22 + i * 20, 14, 400, ink, false, row.limit));
    const baseline = row.stacked ? y + row.height - 14 : y + 22;
    if (!hidden) text(row.balance, row.stacked ? 24 : 242, baseline, 14, 400, ink, !row.stacked, row.stacked ? 162 : 104);
    text(row.delta, 360, baseline, 14, 600, row.tone, true, row.stacked ? 162 : 110);
    y += row.height;
  }
  ctx.translate(0, omittedHeight);
  text(summary.time ? "截至 " + summary.time + " · 上海时间" : "资产快照", 24, height - 26, 12, 400, muted);
  text(demo ? "虚构示例" : hidden ? "金额已隐藏" : currency, 360, height - 26, 12, 400, muted, true);
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("png")), "image/png"));
}
