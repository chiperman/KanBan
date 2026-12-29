import { projectSourceHistory, preferSourceHistory } from "@/domain/source-history-projection";
import { createHash } from "node:crypto";
import type { CryptoHistoryEvidence, CryptoHistoryProof, DailyAssetSourceSnapshot, DailyAssetTrendObservation, ImportedAssetSourceHistoryObservation } from "@/domain/asset-history";
import type { AssetSourceSummary } from "@/domain/asset-sources";
import { combinedCryptoHistory, cryptoHistoryMembers, cryptoPriority, usableCryptoObservation,
  type CryptoHistoryDelta, type CryptoHistoryReview, type CryptoHistorySource } from "@/domain/crypto-history";
import { automaticBookValues, projectInvestmentBook, type BookViewState } from "@/domain/investment-books";
import type { ManualAssetRecord } from "@/domain/manual-asset-records";
import { scopeAssetObservations } from "@/domain/total-asset-trend";
import { decimalAdd, decimalCompare } from "@/domain/decimal";
import { sourceInvestmentBookId } from "@/domain/source-investment-book";
import { isCalendarDay, isRecord } from "@/shared/guards";

export class CryptoHistoryError extends Error {}
export interface CryptoHistoryStore {
  reviewCryptoHistory(today: string, contents?: unknown, revision?: string): CryptoHistoryReview;
}
type Source = Pick<AssetSourceSummary, "id" | "kind" | "label" | "displayName" | "investmentBookId" | "accountId">;
type Imported = ImportedAssetSourceHistoryObservation;
type ReviewInputs = {
  accounts: AssetSourceSummary[];
  observations: DailyAssetTrendObservation[];
  history: Imported[];
  state: BookViewState;
  manualRecords: ManualAssetRecord[];
};

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function cryptoSource(source: Source): CryptoHistorySource | undefined {
  if (source.kind === "manual" || source.kind === "longbridge" || !source.accountId.trim() ||
      sourceInvestmentBookId(source) !== "crypto") return;
  return { sourceId: source.id, kind: source.kind, label: source.displayName || source.label,
    account: digest([source.id, source.kind, source.accountId]) };
}

function amount(value: unknown, label: string) {
  if (typeof value !== "string" || !/^\d{1,24}(?:\.\d{1,48})?$/.test(value)) {
    throw new CryptoHistoryError(`${label} 需要非负的美元金额字符串，缺失请省略当天记录`);
  }
  return decimalAdd(value);
}

function evidence(raw: Record<string, unknown>, label: string): CryptoHistoryEvidence {
  const { basis, reference, reportedUsd } = raw;
  if (basis !== "official" && basis !== "reconciled" && basis !== "reconstructed" && basis !== "estimated") {
    throw new CryptoHistoryError(`${label} 的依据类型无效`);
  }
  if (typeof reference !== "string" || !reference.trim() || reference.length > 320) {
    throw new CryptoHistoryError(`${label} 需要提供可核对的原件或流水依据，最多 320 个字符`);
  }
  return { basis, reference: reference.trim(), ...(reportedUsd !== undefined && { reportedUsd: amount(reportedUsd, label) }) };
}

export function readCryptoProof(raw: unknown, label: string): CryptoHistoryProof {
  if (!isRecord(raw) || typeof raw.account !== "string" || !/^[a-f0-9]{64}$/.test(raw.account)) {
    throw new CryptoHistoryError(`${label} 的账户标识无效`);
  }
  const proof: CryptoHistoryProof = { account: raw.account, ...evidence(raw, label) };
  if (raw.prior !== undefined) {
    if (!Array.isArray(raw.prior) || raw.prior.length > 3) throw new CryptoHistoryError(`${label} 旧版证据无效`);
    let rank = 0;
    proof.prior = raw.prior.map(row => {
      if (!isRecord(row)) throw new CryptoHistoryError(`${label} 旧版证据无效`);
      const prior = evidence(row, label);
      if (cryptoPriority[prior.basis] <= rank || cryptoPriority[prior.basis] >= cryptoPriority[proof.basis]) {
        throw new CryptoHistoryError(`${label} 证据顺序无效`);
      }
      rank = cryptoPriority[prior.basis];
      return { ...prior, usd: amount(row.usd, label) };
    });
  }
  return proof;
}

export const cryptoCutoff = (day: string) => day + "T15:59:59.999Z";

function parseHistory(input: unknown, sources: CryptoHistorySource[], today: string) {
  if (!isRecord(input) || input.format !== "kanban.crypto-history.v1" || input.timezone !== "Asia/Shanghai" ||
      input.currency !== "USD" || !Array.isArray(input.sources)) {
    throw new CryptoHistoryError("请选择按本机模板整理的上海日末美元历史");
  }
  const incoming: Imported[] = [];
  const seen = new Set<string>();
  for (const group of input.sources) {
    if (!isRecord(group) || !Array.isArray(group.days)) throw new CryptoHistoryError("来源或逐日明细格式错误");
    const source = sources.find(item => item.sourceId === group.sourceId);
    if (!source || group.kind !== source.kind || group.account !== source.account) {
      throw new CryptoHistoryError("账户身份与当前来源不一致，请重新下载模板核对");
    }
    if (seen.has(source.sourceId)) throw new CryptoHistoryError(`${source.label} 在文件中重复出现`);
    seen.add(source.sourceId);
    const days = new Set<string>();
    for (const [index, raw] of group.days.entries()) {
      if (!isRecord(raw) || !isCalendarDay(raw.day) || raw.day >= today || raw.day < "1900-01-01") {
        throw new CryptoHistoryError(`${source.label} 第 ${index + 1} 项须为 1900 年起且已结束的上海自然日`);
      }
      const day = raw.day;
      const label = source.label + " " + day;
      if (days.has(day)) throw new CryptoHistoryError(`${label} 重复，请只保留核对后的日末金额`);
      days.add(day);
      const cryptoHistory = { account: source.account, ...evidence(raw, label) };
      const complete = cryptoHistory.basis !== "estimated";
      incoming.push({ day, sourceId: source.sourceId, kind: source.kind, label: source.label, cryptoHistory,
        capturedAt: cryptoCutoff(day), complete, status: complete ? "complete" : "incomplete",
        total: { USD: amount(raw.usd, label), CNY: null, HKD: null } });
    }
  }
  if (!incoming.length) throw new CryptoHistoryError("文件里没有逐日金额，请先填写模板");
  return incoming;
}

type Slot = { observed?: DailyAssetSourceSnapshot; saved?: Imported; incoming?: Imported };
function comparison(day: string, { observed, saved, incoming }: Slot, preview: boolean): CryptoHistoryDelta {
  const candidate = incoming ?? saved;
  const selected = candidate ? preferSourceHistory(candidate, observed) : observed;
  const before = preview && saved ? preferSourceHistory(saved, observed) : observed;
  const valid = usableCryptoObservation(day, observed);
  const proof = candidate?.cryptoHistory;
  const useHistory = !!selected?.historyBasis;
  return {
    day, before: before && (before.historyBasis || valid) ? before.total.USD : null,
    after: selected && (useHistory || valid) ? selected.total.USD : null,
    basis: selected?.historyBasis ?? (valid ? "observed" : null),
    ...(observed && !valid && { invalid: true }),
    ...(proof && { reference: proof.reference, reportedUsd: proof.reportedUsd }),
    ...(proof && !useHistory && { candidate: candidate!.total.USD!, candidateBasis: proof.basis }),
  };
}

function bookTotals(today: string, inputs: ReviewInputs, series: CryptoHistoryReview["series"],
  saved: Imported[], selected: Imported[], preview: boolean) {
  const { accounts: sources, state, manualRecords, observations } = inputs;
  const { members, records } = state;
  const scoped = scopeAssetObservations({ observations, sources, currentDay: today, members, manualRecords });
  function project(history: Imported[]) {
    const days = projectSourceHistory(scoped, history, "book");
    const roster = cryptoHistoryMembers(members, history, observations);
    const automaticValues = automaticBookValues("crypto", roster, scoped, today, records, days);
    const book = projectInvestmentBook({ state, bookId: "crypto", sources, manualRecords, currentDay: today, automaticValues });
    return new Map(book.valuations.map(value => [value.day, value]));
  }
  const next = project(selected);
  const prior = preview ? (selected === saved ? next : project(saved)) : undefined;
  const bookDays = Array.from(next.values()).filter(value => value.day < today && value.usesBookTotal)
    .map(value => value.day);
  return combinedCryptoHistory(series, bookDays).map(row => {
    const adopted = next.get(row.day);
    const previous = prior?.get(row.day);
    // 预览只接收当天有依据的估算，不能把走势图沿用的旧余额当成新记录。
    const before = prior ? previous?.amount ?? (row.before !== null ? previous?.estimate ?? null : null) : row.before;
    const after = adopted?.amount ?? (row.basis === "estimated" ? adopted?.estimate ?? null : null);
    const bookBasis = adopted?.usesBookTotal ? adopted.basis : undefined;
    return { day: row.day, before, after, bookBasis, basis: after === null || bookBasis ? null : row.basis,
      reference: after === null ? row.reference ?? "账本缺少必要来源" : undefined };
  });
}

export function planCryptoHistory(today: string, inputs: ReviewInputs, input?: unknown) {
  const { accounts, history, observations, state } = inputs;
  const sources = accounts.map(cryptoSource).filter(source => source !== undefined);
  const byId = new Map(sources.map(source => [source.sourceId, source]));
  const entries = new Map(sources.map(source => [source.sourceId, new Map<string, Slot>()]));
  function slot(sourceId: string, day: string) {
    const days = entries.get(sourceId)!;
    if (!days.has(day)) days.set(day, {});
    return days.get(day)!;
  }
  for (const { day, sources: observed } of observations) {
    if (day >= today) continue;
    for (const row of observed) {
      if (!entries.has(row.sourceId)) continue;
      if (row.kind !== byId.get(row.sourceId)!.kind) {
        throw new CryptoHistoryError("原采集与当前来源类型不一致，请先核对账户");
      }
      slot(row.sourceId, day).observed = row;
    }
  }
  const stored = history.filter(row => entries.has(row.sourceId) && row.day < today);
  for (const row of stored) {
    const source = byId.get(row.sourceId)!;
    if (row.cryptoHistory && (row.cryptoHistory.account !== source.account || source.kind !== row.kind)) {
      throw new CryptoHistoryError(`${source.label} 的历史归属已改变，请先核对账户`);
    }
    slot(row.sourceId, row.day).saved = row;
  }
  const counts = { added: 0, upgraded: 0, retained: 0, unchanged: 0, filled: 0, changed: 0, kept: 0 };
  const changes: Imported[] = [];
  const incoming = input === undefined ? [] : parseHistory(input, sources, today);
  for (const row of incoming) {
    const item = slot(row.sourceId, row.day);
    const current = item.saved;
    const proof = row.cryptoHistory!;
    if (current) {
      const old = current.cryptoHistory;
      if (!old || current.total.USD === null) throw new CryptoHistoryError(`${row.label} ${row.day} 旧导入缺少依据，请先核对`);
      const priority = cryptoPriority[proof.basis] - cryptoPriority[old.basis];
      if (priority < 0) { counts.retained++; continue; }
      if (!priority) {
        if (row.total.USD !== current.total.USD || proof.reference !== old.reference || proof.reportedUsd !== old.reportedUsd) {
          throw new CryptoHistoryError(`${row.label} ${row.day} 与已存的同级证据冲突，未写入任何记录`);
        }
        counts.unchanged++;
        continue;
      }
      const { account: _account, prior = [], ...previous } = old;
      proof.prior = [...prior, { ...previous, usd: current.total.USD }];
      counts.upgraded++;
    } else counts.added++;
    item.incoming = row;
    changes.push(row);
  }
  const selected = changes.length ? [...stored.filter(row => !slot(row.sourceId, row.day).incoming), ...changes] : stored;
  const roster = cryptoHistoryMembers(state.members, selected, observations);
  const members = new Map(roster.filter(m => m.bookId === "crypto").map(m => [m.sourceId, m]));
  const series = sources.map(source => {
    const member = members.get(source.sourceId);
    if (!member) throw new CryptoHistoryError(`${source.label} 的账本归属有变化，请先核对来源范围`);
    const days = Array.from(entries.get(source.sourceId)!, ([day, entry]) => {
      const delta = comparison(day, entry, input !== undefined);
      if (entry.incoming && delta.after !== null) {
        if (delta.before === null) counts.filled++;
        else if (decimalCompare(delta.before, delta.after)) counts.changed++;
        else counts.kept++;
      }
      return delta;
    }).sort((a, b) => a.day.localeCompare(b.day));
    return { ...source, member, days };
  });
  const totals = bookTotals(today, inputs, series, stored, selected, input !== undefined);
  const revision = digest([today, series, totals, stored, incoming]);
  return { review: { series, totals, revision, counts }, changes };
}
