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
  const flows = parsed.map(value => ({
    time: value.time,
    digits: value.digits * power(scale - value.scale),
  })).sort((a, b) => a.time - b.time);
  const unit = power(DIVISION_PRECISION);

  return (end: number) => {
    const span = BigInt(end - start);
    let net = 0n;
    let weighted = 0n;
    for (const flow of flows) {
      if (flow.time > end) break;
      net += flow.digits;
      if (span > 0n) {
        const weight = BigInt(end - flow.time) * unit / span;
        weighted += flow.digits * weight;
      }
    }
    return {
      hasFlows: flows.length > 0 && flows[0].time <= end,
      net: stringify({ digits: net, scale }),
      weighted: span > 0n ? stringify({ digits: weighted, scale: scale + DIVISION_PRECISION }) : null,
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
