interface DecimalParts {
  digits: bigint;
  scale: number;
}

function parse(value: string): DecimalParts {
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(value.trim());
  if (!match) throw new Error(`无效十进制数：${value}`);
  const fraction = match[3] ?? "";
  const digits = BigInt(`${match[2]}${fraction}`);
  return {
    digits: match[1] === "-" ? -digits : digits,
    scale: fraction.length,
  };
}

function power(value: number): bigint {
  return value === 0 ? 1n : 10n ** BigInt(value);
}

function stringify(value: DecimalParts, keepScale = false): string {
  const negative = value.digits < 0n;
  const absolute = negative ? -value.digits : value.digits;
  if (value.scale === 0) return `${negative ? "-" : ""}${absolute}`;
  const digits = absolute.toString().padStart(value.scale + 1, "0");
  const integer = digits.slice(0, -value.scale);
  const rawFraction = digits.slice(-value.scale);
  const fraction = keepScale ? rawFraction : rawFraction.replace(/0+$/, "");
  return `${negative ? "-" : ""}${integer}${fraction ? `.${fraction}` : ""}`;
}

function align(left: DecimalParts, right: DecimalParts) {
  const scale = Math.max(left.scale, right.scale);
  return {
    left: left.digits * power(scale - left.scale),
    right: right.digits * power(scale - right.scale),
    scale,
  };
}

export function decimalAdd(...values: string[]): string {
  let result: DecimalParts = { digits: 0n, scale: 0 };
  for (const value of values) {
    const next = parse(value);
    const aligned = align(result, next);
    result = { digits: aligned.left + aligned.right, scale: aligned.scale };
  }
  return stringify(result);
}

export function decimalSubtract(left: string, right: string): string {
  const subtrahend = parse(right);
  const aligned = align(parse(left), subtrahend);
  return stringify({ digits: aligned.left - aligned.right, scale: aligned.scale });
}

export function decimalMultiply(left: string, right: string): string {
  const a = parse(left);
  const b = parse(right);
  return stringify({ digits: a.digits * b.digits, scale: a.scale + b.scale });
}

const DIVISION_PRECISION = 18;

export function decimalDivide(
  left: string,
  right: string,
  precision = DIVISION_PRECISION,
): string {
  const a = parse(left);
  const b = parse(right);
  if (b.digits === 0n) throw new Error("不能除以零");
  return stringify({
    digits:
      (a.digits * power(b.scale + precision)) /
      (b.digits * power(a.scale)),
    scale: precision,
  });
}

export function createTimeWeightedSum(
  start: number,
  values: readonly { time: number; amount: string }[],
) {
  const parsed = values.map(({ time, amount }) => ({ time, ...parse(amount) }));
  const scale = parsed.reduce((max, value) => Math.max(max, value.scale), 0);
  let cumulative = 0n;
  let elapsed = 0n;
  const flows = parsed.sort((a, b) => a.time - b.time).map(value => {
    const digits = value.digits * power(scale - value.scale);
    cumulative += digits;
    elapsed += digits * BigInt(value.time - start);
    return { time: value.time, net: cumulative, elapsed };
  });
  function prefixAt(end: number) {
    let low = 0;
    let high = flows.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (flows[middle].time <= end) low = middle + 1;
      else high = middle;
    }
    return flows[low - 1];
  }
  // 指定 after 时只计 (after, end] 内的流水。先在相同精度下相减，避免重复折回十进制字符串。
  return (end: number, after?: number) => {
    const last = prefixAt(end);
    const prior = after === undefined ? undefined : prefixAt(after);
    const from = after ?? start;
    const span = end > from ? String(end - from) : null;
    if (last === prior) return { hasFlows: false, net: "0", span, weightedSum: "0" };
    const net = (last?.net ?? 0n) - (prior?.net ?? 0n);
    const elapsed = (last?.elapsed ?? 0n) - (prior?.elapsed ?? 0n);
    // Σ 金额 × 剩余时长 = 区间净额 × (期末 − 固定原点) − 区间内以同一原点计的时间加权和。
    const weighted = net * BigInt(end - start) - elapsed;
    return {
      hasFlows: true,
      net: stringify({ digits: net, scale }),
      span,
      weightedSum: stringify({ digits: weighted, scale }),
    };
  };
}

export function decimalCompare(left: string, right: string): number {
  const aligned = align(parse(left), parse(right));
  return aligned.left < aligned.right ? -1 : aligned.left > aligned.right ? 1 : 0;
}

function roundHalfAwayFromZero(digits: bigint, divisor: bigint): bigint {
  const half = divisor / 2n;
  return (digits + (digits < 0n ? -half : half)) / divisor;
}

export function decimalToFixed(value: string, places: number): string {
  const { digits, scale } = parse(value);
  const rounded = scale <= places
    ? digits * power(places - scale)
    : roundHalfAwayFromZero(digits, power(scale - places));
  return stringify({ digits: rounded, scale: places }, true);
}

export function decimalAllocateRounded(values: string[], places: number): string[] {
  const parsed = values.map(parse);
  const scale = parsed.reduce((max, value) => Math.max(max, value.scale), places);
  const divisor = power(scale - places);
  let total = 0n;
  let allocated = 0n;
  const shares = parsed.map(value => {
    const digits = value.digits * power(scale - value.scale);
    const units = digits / divisor;
    total += digits;
    allocated += units;
    return { units, remainder: digits % divisor, adjusted: false };
  });
  const difference = roundHalfAwayFromZero(total, divisor) - allocated;
  if (difference !== 0n) {
    const step = difference > 0n ? 1n : -1n;
    const ranked = shares.toSorted((a, b) => {
      if (a.remainder === b.remainder) return 0;
      return (a.remainder > b.remainder) === (step > 0n) ? -1 : 1;
    });
    for (const share of ranked.slice(0, Number(difference * step))) {
      share.units += step;
      share.adjusted = true;
    }
  }
  return shares.map(share => stringify({ digits: share.units, scale: places }, !share.adjusted));
}
