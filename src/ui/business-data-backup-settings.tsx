"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import type { BackupRestorePreview, BackupSummary } from "@/server/backup/business-data-backup";
import { BusinessDataBackupDropzone } from "@/ui/business-data-backup-dropzone";
import {
  BackupOutcomeUnknown,
  requestBackupExport,
  requestBackupList,
  requestBackupPreview,
  requestBackupRestore,
  type BackupExport,
} from "@/ui/business-data-backup-requests";
import { DataMaintenanceRow } from "@/ui/data-maintenance-row";
import { formatShanghaiDateTime, formatShanghaiShortDateTime } from "@/ui/shanghai-date-time";
import { VibeSelectField } from "@/ui/vibe/vibe-field";
import { VibeButton, VibeLink } from "@/ui/vibe/vibe-button";
import { useAssetRefresh } from "@/ui/asset-refresh-provider";
import { VibeDialog } from "@/ui/vibe/vibe-dialog";
import { VibeNotice } from "@/ui/vibe/vibe-notice";

interface BackupPreview extends BackupRestorePreview {
  fileName: string;
}

type BackupOperation = "export" | "preview" | "restore" | "upload";

function previewSummary(preview: BackupPreview) {
  const { from, to } = preview.snapshotRange;
  const range = from && to ? `日初基准覆盖 ${from} 至 ${to}。` : "备份中没有日初基准。";
  return `备份含 ${preview.sourceCount} 个账户、${preview.cardCount} 张卡片。${range}将替换当前 ${preview.replaces.sourceCount} 个账户、${preview.replaces.cardCount} 张卡片和 ${preview.replaces.snapshotCount} 条日初基准。`;
}

const NO_BACKUP = "";

function backupOptions(backups: BackupSummary[], selected: string, loading: boolean, failed: boolean) {
  return [
    { label: loading ? "正在读取备份…" : failed ? "备份列表读取失败" : backups.length === 0 ? "暂无可用备份" : "选择备份", value: NO_BACKUP },
    ...(selected && !backups.some((backup) => backup.fileName === selected)
      ? [{ label: selected, value: selected }]
      : []),
    ...backups.map((backup) => ({
      label: `${backup.fileName}，${
        backup.modifiedAt ? formatShanghaiDateTime(backup.modifiedAt) : "时间未知"
      }`,
      value: backup.fileName,
    })),
  ];
}

function omittedHistorySummary(history: NonNullable<BackupRestorePreview["omittedHistory"]>) {
  const counts = [
    [history.manualAssetRecords, "条手工记录"],
    [history.formalDailySettlements, "条正式日结"],
    [history.importedAssetSourceHistoryObservations ?? 0, "条账户历史估值"],
    [history.sourceInvestmentHistories ?? 0, "份账户投资历史"],
    [history.sourceInvestmentRecords ?? 0, "条账户手工投资记录"],
    [history.investmentBookRecords ?? 0, "条三本账记录或账户范围"],
    [history.investmentCashflows ?? 0, "条旧资金记录"],
  ] as const;
  const discarded = counts.filter(([count]) => count > 0).map(([count, label]) => `${count} ${label}`);
  const trends = history.dailyAssetTrendObservations;
  return [
    discarded.length ? `恢复后将清除${discarded.join("、")}。` : "",
    trends ? `现有 ${trends} 天的趋势记录将由备份里的日初快照替换。` : "",
  ].join("");
}

export function BusinessDataBackupSettings() {
  const router = useRouter();
  const { clear: clearRefreshState } = useAssetRefresh();
  const [exported, setExported] = useState<BackupExport | null>(null);
  const [preview, setPreview] = useState<BackupPreview | null>(null);
  const [restored, setRestored] = useState<BackupPreview | null>(null);
  const [backups, setBackups] = useState<BackupSummary[]>([]);
  const [loadingBackups, setLoadingBackups] = useState(true);
  const [listError, setListError] = useState("");
  const listRequestRef = useRef<AbortController | null>(null);
  const [fileName, setFileName] = useState(NO_BACKUP);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pending, setPending] = useState<BackupOperation | null>(null);
  const pendingRef = useRef<BackupOperation | null>(null);
  const [error, setError] = useState("");
  const [uploadNeedsCheck, setUploadNeedsCheck] = useState(false);
  const [restoreNeedsCheck, setRestoreNeedsCheck] = useState(false);

  function beginOperation(operation: BackupOperation) {
    if (pendingRef.current !== null) return false;
    pendingRef.current = operation;
    setPending(operation);
    setError("");
    return true;
  }

  function finishOperation() {
    pendingRef.current = null;
    setPending(null);
  }

  async function loadBackups() {
    listRequestRef.current?.abort();
    const request = new AbortController();
    listRequestRef.current = request;
    setLoadingBackups(true);
    setListError("");
    try {
      const result = await requestBackupList(request.signal);
      if (request.signal.aborted) return false;
      setBackups(result);
      return true;
    } catch (caught) {
      if (!request.signal.aborted) {
        setListError(caught instanceof Error ? caught.message : "读取备份列表失败");
      }
      return false;
    } finally {
      if (!request.signal.aborted) setLoadingBackups(false);
    }
  }

  useEffect(() => {
    void loadBackups();
    return () => listRequestRef.current?.abort();
  }, []);

  function selectBackup(next: string) {
    if (pendingRef.current !== null) return;
    setError("");
    setFileName(next);
    setPreview(null);
    setRestored(null);
    setConfirmOpen(false);
    setRestoreNeedsCheck(false);
  }

  async function exportBackup() {
    if (!beginOperation("export")) return;
    setExported(null);
    try {
      const result = await requestBackupExport();
      setExported(result);
      setFileName(result.fileName);
      setPreview(null);
      setRestored(null);
      await loadBackups();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "导出业务数据备份失败");
    } finally {
      finishOperation();
    }
  }

  async function previewRestore() {
    if (pendingRef.current !== null) return;
    const candidate = fileName;
    if (!candidate) {
      setError(backups.length === 0 ? "暂无可恢复的备份" : "请先选择要恢复的备份");
      return;
    }
    if (!beginOperation("preview")) return;
    setRestoreNeedsCheck(false);
    try {
      const result = await requestBackupPreview(candidate);
      setPreview({ ...result, fileName: candidate });
      setRestored(null);
    } catch (caught) {
      setPreview(null);
      setError(caught instanceof Error ? caught.message : "无法预演恢复");
    } finally {
      finishOperation();
    }
  }

  async function restore() {
    if (pendingRef.current !== null) return;
    if (!preview || preview.fileName !== fileName) {
      setError("备份选择已变化，请重新预演恢复");
      return;
    }
    const candidate = preview.fileName;
    if (!beginOperation("restore")) return;
    try {
      const result = await requestBackupRestore(candidate, preview);
      const restoredPreview = { ...result, fileName: candidate };
      setPreview(null);
      setRestored(restoredPreview);
      setRestoreOpen(false);
      setConfirmOpen(false);
      setRestoreNeedsCheck(false);
      clearRefreshState();
      router.refresh();
    } catch (caught) {
      setPreview(null);
      setConfirmOpen(false);
      setRestoreNeedsCheck(caught instanceof BackupOutcomeUnknown);
      setError(caught instanceof Error ? caught.message : "恢复业务数据失败");
    } finally {
      finishOperation();
    }
  }

  const latest = backups.reduce((time, backup) =>
    backup.modifiedAt ? Math.max(time, Date.parse(backup.modifiedAt)) : time, -Infinity);
  const summary = loadingBackups ? "正在读取…" : listError ? "读取失败"
    : Number.isFinite(latest) ? `上次备份 ${formatShanghaiShortDateTime(new Date(latest))}`
      : backups.length ? "备份时间未知" : "暂无备份";
  const listFailure = listError && (
    <VibeNotice
      actions={<VibeButton disabled={pending !== null} onClick={() => void loadBackups()} variant="text">重试</VibeButton>}
      role="alert" tone="error"
    >{listError}</VibeNotice>
  );
  const failure = error && !uploadNeedsCheck && !restoreNeedsCheck && (
    <VibeNotice role="alert" tone="error">{error}</VibeNotice>
  );

  return (
    <DataMaintenanceRow
      id="business-data-backup-title" title="备份与恢复"
      summary={summary} tone={listError ? "error" : undefined}
    >
      <div className="business-data-backup-settings__actions">
        <VibeButton
          disabled={pending !== null}
          onClick={() => void exportBackup()}
          type="button" variant="outline" size="compact"
        >{pending === "export" ? "正在导出…" : "导出备份"}</VibeButton>
        <VibeButton
          disabled={pending !== null}
          onClick={() => {
            setRestoreOpen(true);
            setExported(null);
            setRestored(null);
            setError("");
          }}
          type="button" variant="outline" size="compact"
        >恢复备份</VibeButton>
      </div>
      {!restoreOpen && <>
        {listFailure}
        {failure}
        {exported && <VibeNotice role="status" tone="success">
          已导出本机备份 {exported.fileName}。{exported.warning}
        </VibeNotice>}
        {restored && <VibeNotice
          actions={<VibeLink href="/assets?picker=open" variant="text">管理账户并重新授权</VibeLink>}
          role="status" tone="success"
        >已恢复。自动账户需重新授权。</VibeNotice>}
      </>}
      {restoreOpen && <VibeDialog
        title="恢复备份"
        titleId="business-data-restore-title"
        className="business-data-restore"
        description="恢复会替换当前业务数据。备份不含凭证、令牌和密钥。"
        onClose={() => {
          setRestoreOpen(false);
          setPreview(null);
          setError("");
        }}
        pending={pending !== null}
        actions={requestClose => <>
          <VibeButton type="button" variant="text" disabled={pending !== null} onClick={requestClose}>取消</VibeButton>
          {preview ? <VibeButton
            type="button" variant="primary" disabled={pending !== null} onClick={() => setConfirmOpen(true)}
          >恢复此备份</VibeButton> : <VibeButton
            type="button" variant="primary" disabled={pending !== null || !fileName || uploadNeedsCheck}
            onClick={() => void previewRestore()}
          >{pending === "preview" ? "正在预演…" : "预演恢复"}</VibeButton>}
        </>}
        confirmation={confirmOpen && preview ? {
          title: "确认恢复备份？",
          description: <>
            {previewSummary(preview)}自动账户需重新授权。
            {preview.omittedHistory ? omittedHistorySummary(preview.omittedHistory) : null}
          </>,
          onCancel: () => setConfirmOpen(false),
          actions: <>
            <VibeButton type="button" variant="text" disabled={pending !== null} onClick={() => setConfirmOpen(false)}>取消</VibeButton>
            <VibeButton type="button" tone="danger" disabled={pending !== null} onClick={() => void restore()}>
              {pending === "restore" ? "正在恢复…" : "确认恢复"}
            </VibeButton>
          </>,
        } : undefined}
      >
        <VibeSelectField
          disabled={pending !== null}
          fieldId="business-data-backup-file-name"
          label="选择备份"
          onValueChange={selectBackup}
          options={backupOptions(backups, fileName, loadingBackups, listError !== "")}
          value={fileName}
        />
        {listFailure}
        <BusinessDataBackupDropzone
          disabled={pending !== null || uploadNeedsCheck}
          onUploadStart={() => {
            if (!beginOperation("upload")) return false;
            setPreview(null);
            setRestored(null);
            setConfirmOpen(false);
            return true;
          }}
          onUploadEnd={finishOperation}
          onUploaded={(backup) => {
            setFileName(backup.fileName);
            setPreview(null);
            setRestored(null);
            void loadBackups();
          }}
          onError={(message, outcomeUnknown = false) => {
            setError(message);
            setUploadNeedsCheck(outcomeUnknown);
          }}
        />
        {uploadNeedsCheck ? <VibeNotice
          actions={(
            <VibeButton
              disabled={loadingBackups || pending !== null}
              onClick={async () => {
                if (await loadBackups()) { setUploadNeedsCheck(false); setError(""); }
              }}
              type="button"
              variant="text"
            >{loadingBackups ? "正在读取…" : "重新读取备份列表"}</VibeButton>
          )}
          role="alert"
          tone="warning"
        >
          {error || "尚未确认上传结果，请先核对备份列表中的文件名与时间。"}
        </VibeNotice> : null}
        {restoreNeedsCheck ? <VibeNotice role="alert" tone="warning">
          {error || "未能确认恢复结果，请先核对当前数据，再重新预演恢复。"}
        </VibeNotice> : null}
        {failure}
        {preview && <div className="business-data-restore__preview">
          <p>{previewSummary(preview)}</p>
          <VibeNotice tone="warning">
            {preview.warning}
            {preview.omittedHistory ? omittedHistorySummary(preview.omittedHistory) : null}
          </VibeNotice>
        </div>}
      </VibeDialog>}
    </DataMaintenanceRow>
  );
}
