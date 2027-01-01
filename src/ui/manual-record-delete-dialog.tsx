"use client";

import { useState } from "react";
import { isManualAssetSourcePaused } from "@/domain/asset-sources";
import { assetSourceDisplayName } from "@/domain/asset-source-display-name";
import type { ManualAssetRecord } from "@/domain/manual-asset-records";
import type { AssetSourceView } from "@/ui/asset-source-card/types";
import { AssetSourceCommandFeedback, useAssetSourceCommand } from "@/ui/asset-source-command";
import { VibeButton } from "@/ui/vibe/vibe-button";
import { VibeDialog } from "@/ui/vibe/vibe-dialog";

type SourceCommandController = ReturnType<typeof useAssetSourceCommand>;

export function useManualRecordDeletion(sources: AssetSourceView[], records: ManualAssetRecord[]) {
  const operation = useAssetSourceCommand();
  const [record, setRecord] = useState<ManualAssetRecord | null>(null);
  const source = record && sources.find(item => item.id === record.sourceId);
  return {
    blocked: operation.blocked,
    open(target: ManualAssetRecord) {
      if (operation.clearFailure()) setRecord(target);
    },
    dialog: source && record && !isManualAssetSourcePaused(source) ? (
      <ManualRecordDeleteDialog
        operation={operation}
        source={{ ...source, manualRecords: records.filter(row => row.sourceId === source.id) }}
        record={record}
        onClose={() => setRecord(null)}
      />
    ) : (
      <AssetSourceCommandFeedback failure={operation.failure} focusRecoveryOnMount onContinue={operation.continueAfterCheck} />
    ),
  };
}

export function ManualRecordDeleteDialog({
  operation,
  onClose,
  record,
  source,
}: {
  operation: SourceCommandController;
  onClose(): void;
  record: ManualAssetRecord;
  source: AssetSourceView;
}) {
  const name = assetSourceDisplayName(source);
  const latest = source.manualRecords?.find(row => row.day !== record.day);
  const description = !latest
    ? "这是唯一一笔记录。删除后此来源将没有余额记录。"
    : latest.day > record.day
      ? "删除这笔历史记录不会改变当前余额。"
      : `删除后将恢复为 ${latest.day} 的余额。`;

  async function remove() {
    await operation.run(source.id, { action: "delete-manual-record", previous: record }, onClose);
  }

  return (
    <VibeDialog
      alert
      actions={
        <>
          <VibeButton disabled={operation.busy} onClick={onClose} type="button" variant="text">
            取消
          </VibeButton>
          {!operation.needsCheck ? (
            <VibeButton tone="danger" disabled={operation.blocked} onClick={() => void remove()} type="button" variant="outline">
              {operation.pending ? "正在删除…" : "删除数据"}
            </VibeButton>
          ) : null}
        </>
      }
      aria-label={`删除 ${name} ${record.day} 数据`}
      description={description}
      pending={operation.busy}
      onClose={onClose}
      title={`删除 ${name} ${record.day} 数据`}
      titleId="manual-record-delete-dialog-title"
    >
      <AssetSourceCommandFeedback failure={operation.failure} onContinue={() => {
        operation.continueAfterCheck();
        onClose();
      }} />
    </VibeDialog>
  );
}
