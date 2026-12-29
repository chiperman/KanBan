import { EvmAssetPicker } from "../evm-asset-picker";
import type { ManualAssetClass } from "@/domain/assets";
import { investmentBook, type InvestmentBookId } from "@/domain/investment-books";
import { MANUAL_ASSET_CLASS_OPTIONS } from "../source-manual-asset-class-form";
import { VibeDateField } from "../vibe/vibe-date-field";
import { VibeSelectField } from "../vibe/vibe-field";
import { useWorkbenchDisplayPreferences } from "../workbench-display-preferences";
import { AssetFinancialValue } from "@/ui/asset-financial-value";

import {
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
  walletAddresses,
  previews, onWalletToggle,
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
  walletAddresses?: string;
  previews: Preview[];
  onWalletToggle(id: string, key: string): void;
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
  const updating = previews.length > 0 && previews.every(item => item.existingAccount);
  return (
    <div className="asset-source-flow__panel">
      <div role="status">
        {savedProviders.length > 0 ? (
          <p>
            已保存 {savedProviders.map((id) => descriptionFor(id).label).join("、")}
            。取消不会撤销已保存的账户。
          </p>
        ) : null}
      </div>
      {walletAddresses && showSensitiveInfo && <p>
        {walletAddresses.trim().split(/\s+/).map(address =>
          `${address.slice(0, 6)}…${address.slice(-4)}`).join("、")}
      </p>}
      {providerId === "manual" ? (
        <dl className="account-review">
          <div>
            <dt>账户名称</dt>
            <dd>{manualLabel}</dd>
          </div>
        </dl>
      ) : previews.map((current) => {
        const description = descriptionFor(current.provider);
        const progress = recovery === "check" && (uncertainId ?? previews[0]?.id) === current.id
          ? "保存结果待核对" : savedProviders.length > 0 ? "待完成" : null;
        if (isEvmProvider(current.provider)) {
          return <section className="slim-section evm-asset-preview" key={current.id} aria-label={description.label}>
            <strong>{current.account.label}</strong>
            {progress && <p>{progress}</p>}
            {current.total === null && <p>暂无法完整估值</p>}
            {current.walletAssets ? <EvmAssetPicker
              assets={current.walletAssets}
              disabled={pending || recovery !== null}
              onToggle={asset => onWalletToggle(current.id, asset.sourceAsset)}
            /> : <p>{current.existingAccount ? "已添加此钱包。更新连接后保留原有关注范围。" : "保留当前关注范围"}</p>}
          </section>;
        }
        return <dl key={current.id} className="account-review">
          <div>
            <dt>{description.label}</dt>
            <dd>
              <div>{current.account.label}</div>
              {progress && <div>{progress}</div>}
              <p>{description.previewScope(current.accountMode)}</p>
              {current.total ? <span className="account-review__total"><AssetFinancialValue unit={current.total.currency}>
                {showSensitiveInfo ? formatAmount(current.total.amount, current.provider !== "longbridge") : "••••••"}
              </AssetFinancialValue></span> : "暂无法完整估值"}
            </dd>
          </div>
        </dl>;
      })}
      {updating && !isEvmProvider(providerId) && <p className="account-review__existing" role="status">
        已添加此账户。更新授权后保留原有记录和收益归属。
      </p>}
      {!reauthorization && !updating && <div className="slim-section source-enrollment">
        {providerId === "manual" && <VibeSelectField fieldId="new-source-class" label="资产类别"
          disabled={pending} value={manualClass} onValueChange={onManualClass} options={MANUAL_ASSET_CLASS_OPTIONS} />}
        <div className="slim-row">
          <span>收益归属</span>
          <strong>{bookId ? investmentBook(bookId).name : "仅计入资产"}</strong>
        </div>
        {bookId && currentDay && <VibeDateField fieldId="new-source-from" label="纳入日期"
          value={fromDay} max={currentDay} disabled={pending || savedProviders.length > 0} onValueChange={onFromDay} />}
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
            核对账户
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
                ? "确认添加"
                : savedProviders.length > 0
                  ? "重试剩余账户"
                  : isReauthorizing || updating
                    ? isEvmProvider(providerId) ? "确认更新" : "确认更新授权"
                    : "确认并保存"}
          </VibeButton>
        )}
      </div>
    </div>
  );
}
