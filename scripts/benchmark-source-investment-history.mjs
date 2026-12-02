import { createHash } from "node:crypto";
import { analyzeSourceInvestmentAccount } from "../src/domain/source-investment-history.ts";

const RUNS = Number.parseInt(process.argv[2] ?? "5", 10);
const DAY_COUNT = 1_200;
const FLOW_EVERY_DAYS = 4;
const EXPECTED_CHECKSUM = "c35eeafcc61e9ba5279438ce0a25418ec9b386570c4aa0ff9cf46d76808b56e7";

function dayAt(index) {
  const date = new Date(Date.UTC(2023, 0, 1 + index));
  return date.toISOString().slice(0, 10);
}

function createHistory() {
  const records = [];
  for (let index = 1; index <= DAY_COUNT; index += 1) {
    const day = dayAt(index);
    if (index % FLOW_EVERY_DAYS === 0) {
      records.push({
        id: `deposit-${index}`,
        day,
        kind: "deposit",
        amount: String(10 + index % 17),
      });
    }
    records.push({
      id: `valuation-${index}`,
      day,
      kind: "valuation",
      amount: String(1_000 + index),
    });
  }
  return {
    sourceId: "benchmark-source",
    sourceLabel: "Benchmark",
    provider: "benchmark",
    accountId: "benchmark-account",
    accountName: "Benchmark",
    currency: "USD",
    openingInvestment: { day: dayAt(0), amount: "1000" },
    openingBasis: "benchmark",
    records,
    importedAt: "2023-01-01T00:00:00.000Z",
    reconciliation: {
      asOf: dayAt(DAY_COUNT),
      netInvestment: "1000",
      total: "1000",
      profit: "0",
    },
  };
}

function run() {
  const history = createHistory();
  const input = {
    history,
    sourceId: history.sourceId,
    records: [],
    manualRecords: [],
    observations: [],
    currentDay: dayAt(DAY_COUNT),
  };
  const analysis = analyzeSourceInvestmentAccount(input);
  const checksum = createHash("sha256")
    .update(JSON.stringify(analysis.points))
    .digest("hex");
  if (analysis.points.length !== DAY_COUNT) {
    throw new Error(`unexpected point count: ${analysis.points.length}`);
  }
  if (checksum !== EXPECTED_CHECKSUM) {
    throw new Error(`unexpected result checksum: ${checksum}`);
  }
  return checksum;
}

run();
run();
const elapsed = [];
let checksum = "";
for (let index = 0; index < RUNS; index += 1) {
  const startedAt = performance.now();
  checksum = run();
  elapsed.push(performance.now() - startedAt);
}
const sorted = [...elapsed].sort((left, right) => left - right);
const median = sorted[Math.floor(sorted.length / 2)];
console.log(JSON.stringify({
  runs: RUNS,
  points: DAY_COUNT,
  flows: Math.floor(DAY_COUNT / FLOW_EVERY_DAYS),
  medianMs: Number(median.toFixed(2)),
  minMs: Number(sorted[0].toFixed(2)),
  maxMs: Number(sorted.at(-1).toFixed(2)),
  checksum,
}));
