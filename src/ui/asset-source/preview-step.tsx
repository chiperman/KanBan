import type { ManualAssetClass } from "@/domain/assets";
import { investmentBook, type InvestmentBookId } from "@/domain/investment-books";
import { MANUAL_ASSET_CLASS_OPTIONS } from "../source-manual-asset-class-form";
import { VibeDateField } from "../vibe/vibe-date-field";
import { VibeSelectField } from "../vibe/vibe-field";
import { useWorkbenchDisplayPreferences } from "../workbench-display-preferences";
import { AssetFinancialValue } from "@/ui/asset-financial-value";

import {
  assetSourceProvider,
  type AssetSourceProviderDescription,
  type AssetSourceProviderId,
} from "@/domain/asset-source-providers";
import { VibeButton, VibeLink } from "@/ui/vibe/vibe-button";

import {
  formatAmount,
  isEvmProvider,
  type Preview,
  type ProviderSelectionId,
  type Reauthorization,
} from "./shared";

export function SourcePreviewStep({
  manualClass, onManualClass, currentDay, bookId, fromDay, onFromDay,
  providerId,
  savedProviders,
  manualLabel,
  previews,
  descriptionFor,
  recovery,
  uncertainId,
  pending,
  cancelPreview,
  operation,
  reauthorization,
  confirm,
  isReauthorizing,
}: {
  manualClass: ManualAssetClass | "";
  onManualClass(value: ManualAssetClass | ""): void;
  currentDay?: string;
  bookId: InvestmentBookId | null;
  fromDay: string;
  onFromDay(day:string): void;
  providerId: ProviderSelectionId | "";
  savedProviders: AssetSourceProviderId[];
  manualLabel: string;
  previews: Preview[];
  descriptionFor(id: AssetSourceProviderId): AssetSourceProviderDescription;
  recovery: "revalidate" | "check" | null;
  uncertainId: string | null;
  pending: boolean;
  cancelPreview(revalidate?: boolean): Promise<void>;
  operation: "verify" | "save" | "cancel" | null;
  reauthorization?: Reauthorization;
  confirm(): Promise<void>;
  isReauthorizing: boolean;
}) {
  const { showSensitiveInfo } = useWorkbenchDisplayPreferences();
  return (
    <section aria-labelledby="source-flow-preview-title" className="asset-source-flow__panel">
      <h2 id="source-flow-preview-title" tabIndex={-1}>
        确认资产来源
      </h2>
      <div role="status">
        {savedProviders.length > 0 ? (
          <p>
            已保存：{savedProviders.map((id) => assetSourceProvider(id).label).join("、")}
            。已保存来源会保留。
          </p>
        ) : null}
      </div>
      {providerId === "manual" ? (
        <>
          <dl className="source-preview-list vibe-preview-list">
            <div className="vibe-data-row">
              <dt>来源名称</dt>
              <dd>{manualLabel}</dd>
            </div>
          </dl>
        </>
      ) : (
        <>
          <dl className="source-preview-list vibe-preview-list">
            {previews.map((current) => {
              const description = descriptionFor(current.provider);
              return (
                <div className="vibe-data-row" key={current.id}>
                  <dt>{description.label}</dt>
                  <dd>
                    <div>{current.account.label}</div>
                    {isEvmProvider(current.provider) ? (
                      <div>来源标识：{current.account.id}</div>
                    ) : null}
                    {recovery === "check" &&
                    (uncertainId === null
                      ? current.id === previews[0]?.id
                      : uncertainId === current.id) ? (
                      <div>保存结果待核对</div>
                    ) : savedProviders.length > 0 ? (
                      <div>待完成</div>
                    ) : null}
                    {description.previewScope(current.accountMode)}，{" "}
                    <AssetFinancialValue unit={current.total.currency}>
                      {showSensitiveInfo ? formatAmount(current.total.amount, current.provider !== "longbridge") : "••••••"}
                    </AssetFinancialValue>
                  </dd>
                </div>
              );
            })}
          </dl>
        </>
      )}
      {!reauthorization && <div className="slim-section source-enrollment">
        {providerId === "manual" && <VibeSelectField fieldId="new-source-class" label="资产类别"
          disabled={pending} value={manualClass} onValueChange={onManualClass} options={MANUAL_ASSET_CLASS_OPTIONS} />}
        <div className="slim-row">
          <span>收益归属</span>
          <strong>{bookId ? investmentBook(bookId).name : "仅计入资产"}</strong>
        </div>
        {bookId && currentDay && <VibeDateField fieldId="new-source-from" label="纳入日期"
          value={fromDay} max={currentDay} disabled={pending || savedProviders.length > 0} onValueChange={onFromDay} />}
        {bookId && providerId !== "manual" && <small>已接入的账户沿用原有账本范围。</small>}
      </div>}
      <div className="asset-source-flow__actions">
        <VibeButton
          disabled={pending || recovery === "check"}
          onClick={() => void cancelPreview()}
          type="button"
          variant="text"
        >
          {operation === "cancel"
            ? "正在取消…"
            : savedProviders.length > 0
              ? "取消剩余预览"
              : "取消"}
        </VibeButton>
        {recovery === "check" ? (
          <VibeLink
            href={
              reauthorization === undefined
                ? "/assets?picker=open"
                : `/asset-sources/${encodeURIComponent(reauthorization.sourceId)}?view=manage`
            }
            variant="primary"
          >
            核对来源
          </VibeLink>
        ) : recovery === "revalidate" ? (
          <VibeButton
            disabled={pending}
            onClick={() => void cancelPreview(true)}
            type="button"
            variant="primary"
          >
            重新验证
          </VibeButton>
        ) : (
          <VibeButton
            aria-busy={operation === "save"}
            disabled={pending || (!!bookId && (!fromDay || !!currentDay && fromDay > currentDay)) || (providerId !== "manual" && previews.length === 0)}
            onClick={() => void confirm()}
            type="button"
            variant="primary"
          >
            {operation === "save"
              ? "正在保存…"
              : providerId === "manual"
                ? "确认创建来源"
                : isReauthorizing
                  ? "确认更新授权"
                  : savedProviders.length > 0
                    ? "重试剩余来源"
                    : "确认并保存"}
          </VibeButton>
        )}
      </div>
    </section>
  );
}
