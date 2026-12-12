"use client";

import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog";
import { Dialog, DialogBackdrop, DialogContent, DialogDescription, DialogTitle } from "@ui-sdk/react/dialog";
import { useEffect, useRef, useState, type ComponentProps, type FormEventHandler, type HTMLAttributes, type ReactNode } from "react";

import { VibeButton } from "@/ui/vibe/vibe-button";

export interface VibeDialogConfirmation {
  title: string;
  description?: ReactNode;
  actions: ReactNode;
  onCancel(): void;
}

interface VibeDialogProps
  extends Omit<HTMLAttributes<HTMLDivElement>, "onSubmit" | "title"> {
  actions: ReactNode | ((requestClose: () => void) => ReactNode);
  alert?: boolean;
  children?: ReactNode;
  confirmation?: VibeDialogConfirmation;
  description?: ReactNode;
  initialFocus?: ComponentProps<typeof DialogContent>["initialFocus"];
  finalFocus?: ComponentProps<typeof DialogContent>["finalFocus"];
  headerActions?: ReactNode;
  onClose: () => void;
  onSubmit?: FormEventHandler<HTMLFormElement>;
  dirty?: boolean;
  pending?: boolean;
  title: string;
  titleId: string;
}

export function VibeDialog({
  actions,
  alert = false,
  children,
  className,
  confirmation,
  description,
  initialFocus,
  finalFocus,
  headerActions,
  onClose,
  onSubmit,
  dirty = false,
  pending = false,
  title,
  titleId,
  onClickCapture: onOverlayClickCapture,
  onFocusCapture: onOverlayFocusCapture,
  onKeyDownCapture: onOverlayKeyDownCapture,
  ...overlayProps
}: VibeDialogProps) {
  const Root = alert ? AlertDialog : Dialog;
  const Backdrop = alert ? AlertDialogBackdrop : DialogBackdrop;
  const Content = alert ? AlertDialogContent : DialogContent;
  const Title = alert ? AlertDialogTitle : DialogTitle;
  const Description = alert ? AlertDialogDescription : DialogDescription;
  const contentRef = useRef<HTMLDivElement>(null);
  const editingPanelRef = useRef<HTMLElement | null>(null);
  const confirmationPanelRef = useRef<HTMLElement>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const editingFocusRef = useRef<HTMLElement | null>(null);
  const activationViewRef = useRef(false);

  function continueEditing() {
    setConfirmDiscard(false);
  }

  function requestClose() {
    if (pending) return;
    if (activeConfirmation) activeConfirmation.onCancel();
    else if (dirty) {
      setConfirmDiscard(true);
    } else onClose();
  }

  const activeConfirmation = confirmation ?? (confirmDiscard ? {
    title: "放弃当前输入？",
    description: "关闭后将丢弃当前输入。",
    onCancel: continueEditing,
    actions: <>
      <VibeButton type="button" variant="text" disabled={pending} onClick={continueEditing}>继续编辑</VibeButton>
      <VibeButton type="button" tone="danger" disabled={pending} onClick={onClose}>放弃修改</VibeButton>
    </>,
  } : undefined);
  const confirming = !!activeConfirmation;
  const confirmationTitleId = `${titleId}-confirmation`;
  const confirmationDescriptionId = `${confirmationTitleId}-description`;
  const descriptionId = `${titleId}-description`;
  const describedBy = [
    overlayProps["aria-describedby"],
    description ? descriptionId : undefined,
  ].filter((value): value is string => Boolean(value)).join(" ") || undefined;

  function acceptsActivation(continuing: boolean) {
    // 连续点击和按键连发不能跨过确认视图，新一次操作正常执行。
    if (continuing && activationViewRef.current !== confirming) return false;
    activationViewRef.current = confirming;
    return true;
  }

  useEffect(() => {
    if (confirming) {
      const firstAction = confirmationPanelRef.current?.querySelector<HTMLElement>(
        '.vibe-dialog__footer :is(button:not(:disabled), a[href])',
      );
      (firstAction ?? contentRef.current)?.focus({ preventScroll: true });
      return;
    }
    const field = editingFocusRef.current;
    if (field?.isConnected && !field.matches(":disabled")) field.focus({ preventScroll: true });
  }, [confirming]);

  const panelContent = (
    <>
      <header className="vibe-dialog__header">
        <div className="vibe-dialog__heading">
          <Title id={titleId}>{title}</Title>
        </div>
        {headerActions ? (
          <div className="vibe-dialog__header-actions">{headerActions}</div>
        ) : null}
      </header>
      <div className="vibe-dialog__body">
        {description ? <Description className="vibe-dialog__copy" id={descriptionId}>{description}</Description> : null}
        {children}
      </div>
      <footer className="vibe-dialog__footer">{typeof actions === "function" ? actions(requestClose) : actions}</footer>
    </>
  );
  const panelClassName = ["vibe-dialog", className].filter(Boolean).join(" ");
  const hasExplicitLabel = typeof overlayProps["aria-label"] === "string";

  return (
    <Root
      defaultOpen
      dismissible={!pending}
      onOpenChange={(open, details) => {
        if (open) return;
        if (dirty || confirming || pending) details.cancel();
        requestClose();
      }}
    >
      <Backdrop className="vibe-dialog-backdrop" />
      <Content
        ref={contentRef}
        initialFocus={alert ? () => contentRef.current?.querySelector<HTMLElement>(".vibe-dialog__footer button:not(:disabled)") ?? null : initialFocus}
        finalFocus={finalFocus}
        className={panelClassName}
        data-vibe-component="modal"
        {...overlayProps}
        aria-busy={pending || overlayProps["aria-busy"]}
        aria-label={confirming ? undefined : overlayProps["aria-label"]}
        aria-labelledby={confirming
          ? confirmationTitleId
          : overlayProps["aria-labelledby"] ?? (hasExplicitLabel ? undefined : titleId)}
        aria-describedby={confirming
          ? (activeConfirmation.description ? confirmationDescriptionId : undefined)
          : describedBy}
        onClickCapture={(event) => {
          if (!acceptsActivation(event.detail > 1)) {
            event.preventDefault();
            event.stopPropagation();
            return;
          }
          onOverlayClickCapture?.(event);
        }}
        onFocusCapture={(event) => {
          onOverlayFocusCapture?.(event);
          if (
            !confirming &&
            event.target instanceof HTMLElement &&
            editingPanelRef.current?.contains(event.target)
          ) editingFocusRef.current = event.target;
        }}
        onKeyDownCapture={(event) => {
          if (!acceptsActivation(event.repeat)) {
            event.preventDefault();
            event.stopPropagation();
            return;
          }
          onOverlayKeyDownCapture?.(event);
        }}
      >
        {/* 确认视图独立于保存表单，隐藏时保留草稿、校验和控件身份。 */}
        {onSubmit ? (
          <form
            ref={node => { editingPanelRef.current = node; }}
            className="vibe-dialog__view"
            hidden={confirming}
            inert={confirming}
            onSubmit={event => {
              if (confirming || pending) event.preventDefault();
              else onSubmit(event);
            }}
          >
            {panelContent}
          </form>
        ) : (
          <section
            ref={node => { editingPanelRef.current = node; }}
            className="vibe-dialog__view"
            hidden={confirming}
            inert={confirming}
          >
            {panelContent}
          </section>
        )}
        {activeConfirmation ? (
          <section ref={confirmationPanelRef} className="vibe-dialog__view">
            <header className="vibe-dialog__header">
              <div className="vibe-dialog__heading">
                <Title id={confirmationTitleId}>{activeConfirmation.title}</Title>
              </div>
            </header>
            <div className="vibe-dialog__body">
              {activeConfirmation.description ? (
                <Description className="vibe-dialog__copy" id={confirmationDescriptionId}>{activeConfirmation.description}</Description>
              ) : null}
            </div>
            <footer className="vibe-dialog__footer">{activeConfirmation.actions}</footer>
          </section>
        ) : null}
      </Content>
    </Root>
  );
}
