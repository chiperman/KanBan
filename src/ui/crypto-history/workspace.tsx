"use client";

import { FileInput, FileInputTrigger } from "@ui-sdk/react/file-input";
import { useEffect, useRef, useState } from "react";
import { cryptoHistoryFileLimit, cryptoTemplate, type CryptoHistoryReview } from "@/domain/crypto-history";
import { WorkbenchPageHeader } from "@/ui/workbench-page-header";
import { VibeButton } from "@/ui/vibe/vibe-button";
import { VibeDisclosure } from "@/ui/vibe/vibe-disclosure";
import { useWorkbenchDisplayPreferences } from "@/ui/workbench-display-preferences";
import { CryptoComparison } from "./comparison";

type Preview = { document: unknown; review: CryptoHistoryReview };

async function requestHistory(body?: { action: "preview" | "apply"; document: unknown; revision?: string }) {
  const response = await fetch("/api/crypto-history", body ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  } : { cache: "no-store" });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || "未能读取历史，请重试");
  return value as CryptoHistoryReview;
}

function downloadTemplate(review: CryptoHistoryReview) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([JSON.stringify(cryptoTemplate(review.series), null, 2)], { type: "application/json" }));
  link.download = "虚拟货币历史模板.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function impact(counts: CryptoHistoryReview["counts"]) {
  return `补齐 ${counts.filled} 条，金额变化 ${counts.changed} 条，保留原值 ${counts.kept} 条`;
}

function TemplateGuide() {
  return <VibeDisclosure className="ch-guide" summary="如何填写导入模板">
    <p>下载本机 JSON 模板，保留账户标识。在对应来源的 <code>days</code> 数组中，每个已结束的上海自然日填一项。仅填有依据的日期，金额用美元字符串，确认为零时填 "0"。</p>
    <code>{'{"day":"2025-01-31","usd":"123.45","basis":"official","reference":"1 月结单第 2 页"}'}</code>
    <p><code>official</code> 为同范围官方日结，<code>reconciled</code> 为明细证实的修正。两者优先于原采集。<code>reconstructed</code> 为流水重建，<code>estimated</code> 为估算，均只在缺少有效采集时采用。</p>
    <p>请在 <code>reference</code> 写明可核对的依据，可用 <code>reportedUsd</code> 保留原表美元值。文件限 12 MB。相同日期的同级依据有冲突时，整批暂停。</p>
  </VibeDisclosure>;
}

export function CryptoHistoryWorkspace({ currentDay }: { currentDay: string }) {
  const { showSensitiveInfo } = useWorkbenchDisplayPreferences();
  const [stored, setStored] = useState<CryptoHistoryReview>();
  const [preview, setPreview] = useState<Preview>();
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const working = useRef(false);

  useEffect(() => {
    let disposed = false;
    requestHistory().then(data => { if (!disposed) setStored(data); })
      .catch(() => { if (!disposed) setError("未能读取本机历史，请重新加载"); })
      .finally(() => { if (!disposed) setBusy(false); });
    return () => { disposed = true; };
  }, []);

  async function upload(file?: File) {
    if (working.current || !showSensitiveInfo || (!file && !preview)) return;
    working.current = true;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      if (file) {
        setPreview(undefined);
        if (file.size > cryptoHistoryFileLimit) throw new Error("文件超过 12 MB，请分批导入");
        let document: unknown;
        try { document = JSON.parse(await file.text()); }
        catch { throw new Error("请选择按模板填写的 JSON 文件"); }
        const review = await requestHistory({ action: "preview", document });
        setPreview({ document, review });
      } else if (preview) {
        const { document, review: { revision } } = preview;
        const { counts } = await requestHistory({ action: "apply", document, revision });
        setPreview(undefined);
        setMessage(`已导入。按来源和日期统计，${impact(counts)}。`);
        setStored(undefined);
        setStored(await requestHistory());
      }
    } catch (reason) {
      if (!file) setPreview(undefined);
      const fallback = file ? "预览失败，请检查文件后重试" : "请刷新页面核对本机记录后再继续";
      setError(reason instanceof Error && !(reason instanceof TypeError) && !(reason instanceof SyntaxError)
        ? reason.message : fallback);
    } finally {
      setBusy(false);
      working.current = false;
    }
  }

  const active = preview?.review ?? stored;
  const counts = preview?.review.counts;
  const canUpload = showSensitiveInfo && !!stored?.series.length && !busy;
  return <>
    <WorkbenchPageHeader title="虚拟货币历史" backLink={{ href: "/settings?view=data", label: "返回数据与维护" }}
      actions={stored?.series.length ? <div className="ch-controls">
        <VibeButton variant="text" size="compact" disabled={!canUpload} onClick={() => downloadTemplate(stored)}>下载模板</VibeButton>
        <FileInput className="ch-upload" accept=".json,application/json" value={[]} disabled={!canUpload}
          onReject={() => setError("请选择 JSON 格式的历史文件")}
          onValueChange={([file]) => { if (file) void upload(file); }}>
          <FileInputTrigger render={<VibeButton variant="outline" size="compact">选择文件预览</VibeButton>} />
        </FileInput>
      </div> : null} />
    {busy && <p role="status">{!stored ? "正在读取历史…" : preview ? "正在核对并写入…" : "正在预览…"}</p>}
    {error && <div className="ch-controls" role="alert">
      {showSensitiveInfo ? error : "未能完成历史操作"}
      <VibeButton size="compact" variant="outline" onClick={() => location.reload()}>重新加载</VibeButton>
    </div>}
    {message && <p role="status">{message}</p>}
    {!showSensitiveInfo && <p>已隐藏金额。显示敏感信息后可以导入和查看原始依据。</p>}
    {counts && <div className="ch-preview">
      <div role="status"><strong>导入预览</strong>
        <p>按来源和日期统计，{impact(counts)}。</p>
        <p>新增 {counts.added} 条依据，升级 {counts.upgraded} 条，跳过 {counts.retained + counts.unchanged} 条重复或优先级较低的依据。</p>
        <p>原采集、整账记录和本金均保留。估算仅作参考。</p>
      </div>
      <div className="ch-controls">
        <VibeButton size="compact" variant="text" disabled={busy} onClick={() => setPreview(undefined)}>取消预览</VibeButton>
        <VibeButton size="compact" disabled={!canUpload || !counts.added && !counts.upgraded}
          onClick={() => void upload()}>确认导入</VibeButton>
      </div>
    </div>}
    {active && (active.series.length
      ? <CryptoComparison key={active.revision} review={active} currentDay={currentDay} preview={!!preview} />
      : <p>还没有归入虚拟货币账本的自动来源。请先接入交易所或观察钱包。</p>)}
    {!!stored?.series.length && showSensitiveInfo && <TemplateGuide />}
  </>;
}
