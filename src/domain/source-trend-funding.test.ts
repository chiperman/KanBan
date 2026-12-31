import assert from "node:assert/strict";
import test from "node:test";
import { bookHistoryPrefix, type BookRecord } from "./investment-books";
import type { SourceInvestmentHistory } from "./source-investment-history";
import { sourceTrendFunding } from "./source-trend-funding";

const recordedAt = "2027-01-01T16:30:00.000Z";
const base = {
  bookId: "a-shares", day: "2026-12-31", currency: "CNY", amount: "53", kind: "deposit", note: "", recordedAt,
} as const;
const migration = { ...base, id: "original", origin: "manual", originKey: "source-record:original", sourceId: "alpha" } as const;
const imported: SourceInvestmentHistory = {
  sourceId: "alpha", sourceLabel: "合成甲", provider: "demo", accountId: "alpha:account", accountName: "合成甲",
  currency: "CNY", openingInvestment: { day: "2026-12-30", amount: "0" }, openingBasis: "隔离用例",
  importedAt: recordedAt, records: [], reconciliation: { asOf: "2027-01-01", total: "53", netInvestment: "53", profit: "0" },
};

test("账户出入金只使用证据相符的迁移原件与生效更正", () => {
  const original = { ...base, id: migration.id, sourceId: "alpha" };
  const state = { imports: [], records: [migration] };
  assert.deepEqual(sourceTrendFunding("alpha", state, null, [original]),
    [{ day: "2026-12-31", kind: "deposit", amount: "53", currency: "CNY" }]);
  const conflictingCopy = { ...original, sourceId: "beta" };
  assert.deepEqual(sourceTrendFunding("alpha", state, null, [conflictingCopy]), []);
  assert.deepEqual(sourceTrendFunding("beta", state, null, [conflictingCopy]), []);

  const importedId = `${bookHistoryPrefix(imported)}:deposit`;
  const records: BookRecord[] = [
    { ...base, id: importedId, origin: "import", originKey: importedId, voidedAt: recordedAt },
    { ...base, id: "corrected", origin: "manual", originKey: "manual:corrected", replacesId: importedId,
      day: "2027-01-01", amount: "137", joinSourceId: "beta" },
  ];
  const corrected = { imports: [imported], records };
  assert.deepEqual(sourceTrendFunding("alpha", corrected, imported, []), []);
  assert.deepEqual(sourceTrendFunding("beta", corrected, imported, []), []);
  records[1].joinSourceId = "alpha";
  assert.deepEqual(sourceTrendFunding("alpha", corrected, imported, []),
    [{ day: "2027-01-01", kind: "deposit", amount: "137", currency: "CNY" }]);
});
