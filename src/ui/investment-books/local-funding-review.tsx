import type { BookViewState } from "@/domain/investment-books";
import { investmentBook } from "@/domain/investment-books";
import type { TzzbStatus } from "@/shared/tzzb-preview";
import { useWorkbenchDisplayPreferences } from "../workbench-display-preferences";
import { useAssetSourceCommand, AssetSourceCommandFeedback } from "../asset-source-command";
import { VibeSelectField } from "../vibe/vibe-field";
import { VibeDisclosure } from "../vibe/vibe-disclosure";
import { fundingCandidates } from "./local-books";

// 只在同日同额时请求核对。普通账本始终不接收本机子账户标识。
export function LocalFundingReview({ status, state, reload }: {
  status: TzzbStatus; state: BookViewState; reload(): void;
}) {
  const { showSensitiveInfo } = useWorkbenchDisplayPreferences();
  const saving = useAssetSourceCommand({ revision: status.revision ?? "", reload });
  if (!showSensitiveInfo || !status.revision) return null;
  const rows = state.scopeChanges?.flatMap(join => {
    if (join.reason !== "join" || !join.sourceId.startsWith("tzzb:")) return [];
    const account = status.assets?.accounts.find(row => "tzzb:" + row.key === join.sourceId);
    const portfolio = account?.portfolio;
    if (!account || !portfolio) return [];
    const { bookId, day: fromDay, amount } = join;
    const choices = fundingCandidates(state.records, bookId, fromDay, amount);
    if (!choices.length) return [];
    const range = account.ranges?.find(row => row.bookId === bookId && row.fromDay === fromDay);
    const id = account.key + "-" + fromDay;
    const book = investmentBook(bookId);
    const options = [{ value: "independent", label: "与入金无关" }, ...choices.map((row, index) => ({
      value: "link:" + row.id, label: "已计入入金 " + (index + 1) + (row.note ? " · " + row.note : ""),
    }))];
    return [{ pending: !join.localFunding, field: <VibeSelectField key={id} fieldId={id}
      label={fromDay + " · " + (account.name || account.kind) + " · " + book.name + " " + amount + " " + book.currency}
      options={options} disabled={saving.blocked} value={!join.localFunding ? null :
        range?.funding?.linked ? "link:" + range.funding.linked : "independent"}
      onValueChange={value => void saving.run("tzzb", { action: "portfolio", key: account.key, portfolio,
        funding: { bookId, fromDay, linked: value === "independent" ? null : value.slice(5),
          candidates: choices.map(row => row.id) } }, () => {})} /> }];
  }) ?? [];
  const conflict = state.scopeChanges?.find(change => change.reason !== "removed" &&
    change.sourceId.startsWith("tzzb:") && change.amount === null && state.records.some(row =>
      row.bookId === change.bookId && row.day === change.day && row.kind === "valuation" &&
      row.origin !== "provider" && row.valuationSource !== "automatic" && !row.voidedAt));
  if (!rows.length && !conflict) return null;
  return <section className="slim-section">
    {conflict && <p role="status">{conflict.day} 的{investmentBook(conflict.bookId).name}整账金额与 TZZB 分类变更在同一天，相关收益待核对。请在「管理记录」中核对当天的「资产金额」。确认不再使用该整账金额后，可{investmentBook(conflict.bookId).automatic ? "点击「修改」后" : "直接"}作废该记录。</p>}
    {!!rows.length && <VibeDisclosure summary={rows.some(row => row.pending) ? "TZZB 有同日同额入金，请核对" : "TZZB 入金关联"}>
      {rows.map(row => row.field)}
    </VibeDisclosure>}
    <AssetSourceCommandFeedback failure={saving.failure} onContinue={saving.continueAfterCheck} />
  </section>;
}
