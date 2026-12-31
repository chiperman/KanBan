"use client";

import { useLayoutEffect, useRef } from "react";
import { useMotionDuration } from "../live-update-motion";

const COUNTER_DURATION_MS = 1_200;
const EASING_PRECISION = 1_000_000;

function easeInOutCubic(progress: number): number {
  return progress < 0.5 ? 4 * progress ** 3 : 1 - 4 * (1 - progress) ** 3;
}

interface ParsedCounterValue {
  symbol: string;
  forcePlus: boolean;
  grouped: boolean;
  suffix: string;
  minus: string;
  scale: number;
  scaledValue: bigint;
}

function parseCounterValue(value: string): ParsedCounterValue | null {
  const match = /^([+−-]?)(HK\$|\$|¥)?(\d+(?:,\d{3})*)(?:\.(\d+))?(%?)$/.exec(value);
  if (!match) return null;

  const [, sign, symbol = "", integer, fraction = ""] = match;
  if (integer.includes(",") && !/^\d{1,3}(?:,\d{3})+$/.test(integer)) {
    return null;
  }

  const digits = `${integer.replaceAll(",", "")}${fraction}`;
  const magnitude = BigInt(digits);

  return {
    symbol,
    suffix: match[5],
    minus: sign === "−" ? "−" : "-",
    forcePlus: sign === "+",
    grouped: integer.includes(","),
    scale: fraction.length,
    scaledValue: sign === "-" || sign === "−" ? -magnitude : magnitude,
  };
}

function rescale(value: ParsedCounterValue, scale: number): bigint {
  if (value.scale === scale) return value.scaledValue;
  if (value.scale < scale) {
    return value.scaledValue * (10n ** BigInt(scale - value.scale));
  }
  return value.scaledValue / (10n ** BigInt(value.scale - scale));
}

function formatCounterValue(
  scaledValue: bigint,
  style: ParsedCounterValue,
): string {
  const negative = scaledValue < 0n;
  const absolute = negative ? -scaledValue : scaledValue;
  const padded = absolute.toString().padStart(style.scale + 1, "0");
  const integerEnd = padded.length - style.scale;
  const rawInteger = padded.slice(0, integerEnd);
  const integer = style.grouped
    ? rawInteger.replace(/\B(?=(\d{3})+(?!\d))/g, ",")
    : rawInteger;
  const fraction = style.scale > 0 ? `.${padded.slice(integerEnd)}` : "";
  const sign = negative ? style.minus : style.forcePlus ? "+" : "";

  return `${sign}${style.symbol}${integer}${fraction}${style.suffix}`;
}

function zeroValue(style: ParsedCounterValue): ParsedCounterValue {
  return { ...style, scaledValue: 0n };
}

export type LiveCounterTransition = { key: string; durationMs: number; onValueChange?: boolean };

interface LiveCounterProps {
  animate?: boolean;
  /** 同一快照内的行情等待当前动画结束，再过渡到最新值。 */
  animationKey?: string;
  paused?: boolean;
  resetKey?: string;
  transition?: LiveCounterTransition;
  value: string;
}

export function useVibeLiveCounter<ElementType extends HTMLElement | SVGElement>({
  animate = false,
  animationKey,
  paused = false,
  resetKey,
  transition,
  value,
}: LiveCounterProps) {
  const transitionKey = transition?.key;
  const onValueChange = transition?.onValueChange ?? false;
  const durationMs = transition?.durationMs ?? COUNTER_DURATION_MS;
  const motionDuration = useMotionDuration(durationMs);
  const counterRef = useRef<ElementType>(null);
  const renderedValueRef = useRef<ParsedCounterValue | null>(null);
  const previousResetKeyRef = useRef(resetKey);
  const previousTransitionKeyRef = useRef(transitionKey);
  const previousAnimationRef = useRef<{ key?: string; animate: boolean } | null>(null);
  const cancelAnimationRef = useRef<(() => void) | null>(null);
  const animationWindowRef = useRef<{
    start: number;
    end: number;
    sample(now: number): ParsedCounterValue;
  } | null>(null);
  const latestValueRef = useRef(value);
  // 文本由计数器管理，避免 React 在行情到达时覆盖正在播放的帧。
  const initialValueRef = useRef(value);

  useLayoutEffect(() => {
    const counter = counterRef.current;
    if (!counter) return;

    const duration = motionDuration.current;
    const target = parseCounterValue(value);
    latestValueRef.current = value;
    const keyChanged = transitionKey !== previousTransitionKeyRef.current;
    const inFlight = cancelAnimationRef.current !== null;
    // 同币种连续更新只替换目标，沿用本轮结束时间。
    const previousWindow = onValueChange && !keyChanged && inFlight ? animationWindowRef.current : null;
    const shouldAnimate = animate && (
      transitionKey === undefined || keyChanged || inFlight ||
      (onValueChange && renderedValueRef.current !== null)
    );
    previousTransitionKeyRef.current = transitionKey;
    const sameBatch = animationKey !== undefined &&
      previousAnimationRef.current?.key === animationKey &&
      previousAnimationRef.current?.animate === animate &&
      previousResetKeyRef.current === resetKey &&
      renderedValueRef.current !== null;
    previousAnimationRef.current = { key: animationKey, animate };
    const motionPreference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const reducedMotion = motionPreference.matches;
    if (sameBatch && target && animate && !paused && !reducedMotion && cancelAnimationRef.current !== null) {
      // 仅保留最新目标，不打断当前动画，也不积压中间行情。
      return;
    }
    cancelAnimationRef.current?.();
    cancelAnimationRef.current = null;
    if (!target) {
      counter.textContent = value;
      counter.dataset.counterState = "static";
      renderedValueRef.current = null;
      previousResetKeyRef.current = resetKey;
      return;
    }

    if (paused && !reducedMotion && renderedValueRef.current !== null) {
      counter.dataset.counterState = "paused";
      return;
    }

    if (!shouldAnimate || reducedMotion) {
      counter.textContent = value;
      counter.dataset.counterState = "complete";
      renderedValueRef.current = target;
      previousResetKeyRef.current = resetKey;
      return;
    }

    const retargetedAt = previousWindow ? performance.now() : undefined;
    const renderedValue = previousWindow && retargetedAt !== undefined
      ? previousWindow.sample(retargetedAt)
      : renderedValueRef.current;
    const startValue =
      (renderedValue === null && transitionKey === undefined) || previousResetKeyRef.current !== resetKey
      ? zeroValue(target)
      : (renderedValue ?? target);
    const startScaledValue = rescale(startValue, target.scale);
    let animationFrame = 0;
    let observer: IntersectionObserver | null = null;
    let cancelled = false;

    counter.dataset.counterState = "waiting";
    renderedValueRef.current = {
      ...startValue,
      scale: target.scale,
      scaledValue: startScaledValue,
    };
    previousResetKeyRef.current = resetKey;

    const startAnimation = (nextTarget = target, targetText = value) => {
      if (cancelled) return;
      const displayedValue = renderedValueRef.current!;
      const startScaledValue = rescale(displayedValue, nextTarget.scale);
      const delta = nextTarget.scaledValue - startScaledValue;
      const frameStyle = {
        ...nextTarget,
        forcePlus: displayedValue.forcePlus || nextTarget.forcePlus,
        grouped: displayedValue.grouped || nextTarget.grouped,
      };
      const renderFrame = (scaledValue: bigint) => {
        counter.textContent = formatCounterValue(scaledValue, frameStyle);
        renderedValueRef.current = { ...frameStyle, scaledValue };
        const direction = scaledValue > 0n ? "positive" : scaledValue < 0n ? "negative" : "neutral";
        if (counter.dataset.counterDirection !== direction) {
          counter.dataset.counterDirection = direction;
        }
      };
      const finish = () => {
        counter.textContent = targetText;
        renderedValueRef.current = nextTarget;
        const queuedText = latestValueRef.current;
        const queuedTarget = parseCounterValue(queuedText);
        if (queuedTarget && queuedText !== targetText) {
          startAnimation(queuedTarget, queuedText);
          return;
        }
        delete counter.dataset.counterDirection;
        counter.dataset.counterState = "complete";
        cancelAnimationRef.current = null;
        motionPreference.removeEventListener("change", finishIfReduced);
      };
      const startedAt = retargetedAt ?? performance.now();
      const frameDuration = Math.min(duration, (previousWindow?.end ?? Infinity) - startedAt);
      if (delta === 0n || frameDuration <= 0) {
        finish();
        return;
      }
      const start = previousWindow?.start ?? startedAt;
      const end = startedAt + frameDuration;
      const initialProgress = (startedAt - start) / (end - start);
      const initialEase = easeInOutCubic(initialProgress);
      const valueAt = (now: number) => {
        const progress = Math.max(0, Math.min((now - startedAt) / frameDuration, 1));
        // 重新瞄准时使用原缓动曲线的剩余部分，避免每次从缓入开始。
        const eased = initialProgress >= 0.5
          ? 1 - (1 - progress) ** 3
          : (easeInOutCubic(initialProgress + (1 - initialProgress) * progress) - initialEase) / (1 - initialEase);
        const easingStep = BigInt(
          Math.round(eased * EASING_PRECISION),
        );
        return startScaledValue + (delta * easingStep) / BigInt(EASING_PRECISION);
      };
      if (onValueChange) {
        animationWindowRef.current = { start, end, sample: now => ({ ...frameStyle, scaledValue: valueAt(now) }) };
      }
      renderFrame(startScaledValue);
      counter.dataset.counterState = "running";

      const step = (now: number) => {
        if (cancelled) return;
        renderFrame(valueAt(now));
        if (now < end) {
          animationFrame = window.requestAnimationFrame(step);
          return;
        }

        finish();
      };

      animationFrame = window.requestAnimationFrame(step);
    };

    const finishIfReduced = () => {
      if (!motionPreference.matches) return;
      cancelAnimationRef.current?.();
      cancelAnimationRef.current = null;
      counter.textContent = latestValueRef.current;
      renderedValueRef.current = parseCounterValue(latestValueRef.current);
      counter.dataset.counterState = "complete";
    };
    cancelAnimationRef.current = () => {
      cancelled = true;
      delete counter.dataset.counterDirection;
      observer?.disconnect();
      window.cancelAnimationFrame(animationFrame);
      motionPreference.removeEventListener("change", finishIfReduced);
    };
    motionPreference.addEventListener("change", finishIfReduced);

    if (transitionKey === undefined && "IntersectionObserver" in window) {
      observer = new IntersectionObserver(
        ([entry]) => {
          if (!entry?.isIntersecting) return;
          observer?.disconnect();
          startAnimation();
        },
        { threshold: 0.6 },
      );
      observer.observe(counter);
    } else {
      startAnimation();
    }
  }, [animate, animationKey, durationMs, motionDuration, onValueChange, paused, resetKey, transitionKey, value]);

  useLayoutEffect(() => () => {
    cancelAnimationRef.current?.();
    cancelAnimationRef.current = null;
    renderedValueRef.current = null;
    previousAnimationRef.current = null;
  }, []);

  return {
    children: initialValueRef.current,
    "aria-label": value,
    "data-counter-state": "idle",
    "data-counter-target": value,
    "data-vibe-component": "live-counter",
    ref: counterRef,
  };
}

export function VibeLiveCounter(props: LiveCounterProps) {
  const counter = useVibeLiveCounter<HTMLSpanElement>(props);
  return <span {...counter} className="vibe-live-counter" />;
}
