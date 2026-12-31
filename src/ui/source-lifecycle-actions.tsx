"use client";

import { useEffect, useRef, useState } from "react";
import { AssetSourceCommandFeedback, type useAssetSourceCommand } from "./asset-source-command";
import { VibeButton } from "./vibe/vibe-button";
import { VibeDialog } from "./vibe/vibe-dialog";

type SourceLifecycleAction = "disconnect" | "restore" | "delete";

export function SourceLifecycleActions({
  operation, sourceId, name, hideConnectionAction, disconnected, disconnectImpact, deleteImpact, disabled, restoreDisabled,
}: {
  operation: ReturnType<typeof useAssetSourceCommand>;
  sourceId: string;
  name: string;
  hideConnectionAction?: boolean;
  disconnected: boolean;
  disconnectImpact: string;
  deleteImpact: string;
  disabled?: boolean;
  restoreDisabled?: boolean;
}) {
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [deleteStep, setDeleteStep] = useState<1 | 2 | null>(null);
  const deleteCancelRef = useRef<HTMLButtonElement>(null);
  const { busy, needsCheck, failure } = operation;
  const blocked = operation.blocked || disabled;
  const pendingAction = operation.pendingRequest?.command.action;

  useEffect(() => {
    if (deleteStep === 2) deleteCancelRef.current?.focus({ preventScroll: true });
  }, [deleteStep]);

  async function run(action: SourceLifecycleAction) {
    if (action === "delete" && deleteStep !== 2) return;
    if (action === "disconnect" && !confirmDisconnect) return;
    await operation.run(sourceId, action === "delete"
      ? { action: "delete-source-data", confirmation: "DELETE_SOURCE_DATA" }
      : { action }, () => {
      setConfirmDisconnect(false);
      setDeleteStep(null);
    });
  }

  function continueAfterCheck() {
    operation.continueAfterCheck();
    setConfirmDisconnect(false);
    setDeleteStep(null);
  }

  const feedback = <AssetSourceCommandFeedback failure={failure} onContinue={continueAfterCheck} />;

  return (
    <>
      <section aria-busy={busy} aria-labelledby="source-danger-heading" className="asset-source-detail__setting-section">
        <h2 id="source-danger-heading">危险操作</h2>
        <div className="asset-source-detail__setting-content">
          {!hideConnectionAction ? (
            <div className="asset-source-detail__management-row">
              <div>
                <h3>{disconnected ? "恢复来源连接" : "断开来源"}</h3>
                <p>{disconnected ? "已断开，数据已保留。恢复连接不会立即同步。" : disconnectImpact}</p>
              </div>
              {disconnected ? (
                <VibeButton
                  disabled={blocked || restoreDisabled}
                  onClick={() => void run("restore")}
                  type="button"
                  variant="outline"
                >
                  {pendingAction === "restore" ? "正在恢复…" : operation.refreshing ? "正在更新…" : "恢复连接"}
                </VibeButton>
              ) : (
                <VibeButton
                  disabled={blocked}
                  onClick={() => { if (operation.clearFailure()) setConfirmDisconnect(true); }}
                  type="button"
                  variant="outline"
                  tone="danger"
                >
                  断开来源
                </VibeButton>
              )}
            </div>
          ) : null}
          <div className="asset-source-detail__management-row">
            <div>
              <h3>删除来源数据</h3>
              <p>{deleteImpact}</p>
            </div>
            <VibeButton
              disabled={blocked}
              onClick={() => { if (operation.clearFailure()) setDeleteStep(1); }}
              type="button"
              variant="outline"
              tone="danger"
            >
              永久删除数据
            </VibeButton>
          </div>
          {!confirmDisconnect && deleteStep === null ? (
            <AssetSourceCommandFeedback failure={failure} focusRecoveryOnMount onContinue={continueAfterCheck} />
          ) : null}
        </div>
      </section>

      {confirmDisconnect ? (
        <VibeDialog
          actions={
            <>
              <VibeButton disabled={busy} onClick={() => setConfirmDisconnect(false)} type="button" variant="text">
                取消
              </VibeButton>
              {!needsCheck ? (
                <VibeButton tone="danger" disabled={blocked} onClick={() => void run("disconnect")} type="button" variant="outline">
                  {operation.pending ? "正在断开…" : "确认断开"}
                </VibeButton>
              ) : null}
            </>
          }
          description={disconnectImpact}
          pending={busy}
          onClose={() => setConfirmDisconnect(false)}
          title={`确认断开 ${name}`}
          titleId="source-disconnect-dialog-title"
        >
          {feedback}
        </VibeDialog>
      ) : null}

      {deleteStep !== null ? (
        <VibeDialog
          alert
          actions={
            <>
              <VibeButton ref={deleteCancelRef} disabled={busy} onClick={() => setDeleteStep(null)} type="button" variant="text">
                取消
              </VibeButton>
              {!needsCheck ? (
                <VibeButton
                  key={deleteStep}
                  data-agent-confirm={deleteStep === 2 ? "永久删除整个来源的数据" : undefined}
                  tone="danger"
                  disabled={blocked}
                  onClick={(event) => {
                    if (event.detail > 1) return;
                    if (deleteStep === 1) setDeleteStep(2);
                    else void run("delete");
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && event.repeat) event.preventDefault();
                  }}
                  type="button"
                  variant="outline"
                >
                  {operation.pending ? "正在删除…" : deleteStep === 1 ? "继续删除" : "确认永久删除"}
                </VibeButton>
              ) : null}
            </>
          }
          description={name + " · " + deleteImpact + " 此操作无法撤销。"}
          pending={busy}
          onClose={() => setDeleteStep(null)}
          title={deleteStep === 1 ? "永久删除来源数据" : "第二次确认永久删除"}
          titleId={deleteStep === 1 ? "source-delete-dialog-title" : "source-delete-confirmation-dialog-title"}
        >
          {deleteStep === 2 ? feedback : null}
        </VibeDialog>
      ) : null}
    </>
  );
}
