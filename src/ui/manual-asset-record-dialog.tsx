"use client";

import { useMemo, useState } from "react";
import type { ManualAssetRecord } from "@/domain/manual-asset-records";
import { isBookMemberOnDay, type BookMember } from "@/domain/source-investment-book";
import { FinancialRecordDialog } from "@/ui/financial-record-dialog";
import { VibeDateField } from "@/ui/vibe/vibe-date-field";
import { VibeDisclosure } from "@/ui/vibe/vibe-disclosure";
import { VibeSelectField } from "@/ui/vibe/vibe-field";
import { VibeAmountField } from "@/ui/vibe/vibe-amount-field";
import { VibeNotice } from "@/ui/vibe/vibe-notice";
import { manualAssetRecordRequest } from "@/ui/financial-record-requests";
import { CURRENCY_OPTIONS } from "@/ui/reporting-currency-options";
import { AssetFinancialValue } from "@/ui/asset-financial-value";
import { useWorkbenchDisplayPreferences } from "@/ui/workbench-display-preferences";
import { formatShanghaiDateTime } from "@/ui/shanghai-date-time";

export function ManualAssetRecordCheck({ sourceId, sourceName, day, records }: {
  sourceId: string; sourceName: string; day: string; records: ManualAssetRecord[];
}) {
  const { showSensitiveInfo } = useWorkbenchDisplayPreferences();
  const record = records.find(row => row.sourceId === sourceId && row.day === day);
  return <div role="status"><VibeNotice tone="info">
    {sourceName}，{day}：{!showSensitiveInfo ? "金额已隐藏，请显示金额后核对。" : record ? <>
      已存资产总额 <AssetFinancialValue unit={record.currency}>{record.amount}</AssetFinancialValue>，保存于 {formatShanghaiDateTime(record.recordedAt)}。请与原窗口输入核对。
      {record.note ? (
        <VibeDisclosure className="manual-asset-record-note" summary="已存备注">
          <p>{record.note}</p>
        </VibeDisclosure>
      ) : null}
    </> : "当前未查到该日的资产总额记录，请刷新后再核对。"}
  </VibeNotice></div>;
}

export function ManualAssetRecordDialog({sourceId,sourceName,currentDay,defaultCurrency,record,records,member,onClose}: {
  sourceId:string; sourceName:string; currentDay:string; defaultCurrency:ManualAssetRecord["currency"]; record?:ManualAssetRecord; member?:BookMember; onClose():void;
  records: ManualAssetRecord[];
}) {
  const { showSensitiveInfo } = useWorkbenchDisplayPreferences();
  const [atOpen] = useState(records);
  const [initial] = useState(() => ({ day: record?.day ?? currentDay, currency: record?.currency ?? defaultCurrency }));
  const [date, setDate] = useState({ day: initial.day, cleared: false });
  const day = date.cleared ? "" : date.day;
  const previous = useMemo(
    () => record ?? atOpen.find(row => row.sourceId === sourceId && row.day === day),
    [atOpen, day, record, sourceId],
  );
  const hidden = !!previous && !showSensitiveInfo;
  const bookId = member?.confirmed && isBookMemberOnDay(member, date.day) ? member.bookId : null;
  const checkBookId = day && bookId;
  const inAShares = bookId === "a-shares";
  const [selectedCurrency, setSelectedCurrency] = useState(initial.currency);
  const currency = inAShares ? "CNY" : selectedCurrency;
  const [amounts, setAmounts] = useState<Partial<Record<ManualAssetRecord["currency"], string>>>({});
  const originalAmount = (unit: string) => record?.currency === unit ? record.amount : "";
  const amount = amounts[currency] ?? originalAmount(currency);
  const replacingCurrency = !!previous && previous.currency !== currency;
  const checkQuery = new URLSearchParams({ recordDay: day, recordFilter: "valuations", recordSource: sourceId });
  const checkHref = checkBookId
    ? `/performance?book=${checkBookId}&view=records&${checkQuery}`
    : `/asset-sources/${encodeURIComponent(sourceId)}?interval=custom&from=${encodeURIComponent(day)}&to=${encodeURIComponent(day)}&checkDay=${encodeURIComponent(day)}`;
  const dirty = day !== initial.day || selectedCurrency !== initial.currency ||
    Object.entries(amounts).some(([unit, value]) => value !== originalAmount(unit));
  return <FinancialRecordDialog ariaLabel={`记录 ${sourceName} 数据`} title={`${record ? "编辑记录" : "添加记录"}，${sourceName}`} titleId="investment-record-title"
    dirty={dirty} disabled={!day || hidden || (replacingCurrency && !amount.trim())} onClose={onClose} checkHref={checkHref} button="保存数据"
    submit={(signal, choices) => manualAssetRecordRequest(sourceId, {day,amount,currency,previous}, signal, choices)}>
    <VibeSelectField disabled fieldId="investment-record-kind" label="记录类型" value="valuation" onValueChange={() => {}} options={[{value:"valuation",label:"资产总额"}]} />
    <VibeDateField disabled={record !== undefined} fieldId="investment-record-day" label="记录日期" max={currentDay} value={day}
      onValueChange={value => setDate({ day: value || date.day, cleared: !value })} />
    {hidden ? (
      <VibeNotice tone="info" role="status">请先显示关键信息，再查看或修改金额。</VibeNotice>
    ) : <>
      <VibeAmountField key={currency} fieldId="investment-record-amount" label="资产总额" kind="balance" value={amount}
        onValueChange={value => setAmounts(current => ({ ...current, [currency]: value }))} />
      <VibeSelectField<ManualAssetRecord["currency"]> fieldId="investment-record-currency" label="币种"
        disabled={inAShares} value={currency} onValueChange={setSelectedCurrency} options={CURRENCY_OPTIONS} />
      <p className="trend-note">{previous && (!record || replacingCurrency)
        ? <>当天已记录 <AssetFinancialValue unit={previous.currency}>{previous.amount}</AssetFinancialValue>，{replacingCurrency && `请填写 ${currency} 金额，`}保存后将更新这笔余额。</>
        : "每天保留一条资产总额。最新记录会更新来源当前金额，入金和出金另行记录。"}</p>
    </>}
  </FinancialRecordDialog>;
}
