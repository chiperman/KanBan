"use client";

import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible";
import { FileInput, FileInputTrigger } from "@ui-sdk/react/file-input";
import type {
  PluginCatalogStatus,
  PluginManagementStatus,
} from "@/domain/plugin-management";
import type { ExternalServiceConfigurationStatus } from "@/server/ports";
import { ExternalServiceSettings } from "@/ui/external-service-settings";
import { VibeIcon } from "@/ui/vibe/vibe-icon";
import { VibeButton, VibeLink, VibeButtonSurface } from "@/ui/vibe/vibe-button";
import { VibeNotice } from "@/ui/vibe/vibe-notice";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { PluginCatalogBrowser } from "./plugin-marketplace/catalog-browser";
import type { TzzbEntry } from "@/shared/tzzb-preview";
import { PluginCommandFeedback } from "./plugin-marketplace/command-feedback";
import { PluginConfirmationDialog } from "./plugin-marketplace/confirmation-dialog";
import { GitHubPluginInstallDialog } from "./plugin-marketplace/github-install-dialog";
import {
  inspectImportedPlugin,
  requestPluginCatalog,
  requestPluginCommand,
  type Confirmation,
  type PluginCommand,
  type PluginCommandFailure,
} from "./plugin-marketplace/requests";

export function PluginMarketplace({
  initialStatus,
  demoMode = false,
  tzzbEntry,
  externalServiceStatus,
}: {
  initialStatus: PluginManagementStatus;
  demoMode?: boolean;
  externalServiceStatus?: ExternalServiceConfigurationStatus | null;
  tzzbEntry?: TzzbEntry;
}) {
  const services = demoMode ? null : externalServiceStatus;
  const [servicesOpen, setServicesOpen] = useState(false);
  const servicesTrigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!services) return;
    function followServicesLink() {
      if (window.location.hash !== "#external-services") return;
      setServicesOpen(true);
      servicesTrigger.current?.focus({ preventScroll: true });
      servicesTrigger.current?.scrollIntoView({ block: "start" });
    }
    followServicesLink();
    window.addEventListener("hashchange", followServicesLink);
    return () => window.removeEventListener("hashchange", followServicesLink);
  }, [services]);

  const [status, setStatus] = useState(initialStatus),
    [catalog, setCatalog] = useState<PluginCatalogStatus | null>(null);
  const [catalogError, setCatalogError] = useState(""),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const [checking, setChecking] = useState(!demoMode),
    [pending, setPending] = useState(false);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [githubOpen, setGithubOpen] = useState(false);
  const [failure, setFailure] = useState<PluginCommandFailure | null>(null);
  const failureRef = useRef<PluginCommandFailure | null>(null);
  const busy = useRef(false),
    router = useRouter();
  const catalogRequest = useRef<AbortController | null>(null),
    importRequest = useRef<AbortController | null>(null),
    commandRequest = useRef<AbortController | null>(null);
  const needsCheck = failure?.outcome === "unconfirmed";
  const blocked = pending || needsCheck;
  const checkCatalog = useCallback(
    async (refresh = false) => {
      if (demoMode) return;
      catalogRequest.current?.abort();
      const controller = new AbortController();
      catalogRequest.current = controller;
      setChecking(true);
      setCatalogError("");
      try {
        const next = await requestPluginCatalog(refresh, controller.signal);
        if (!controller.signal.aborted) setCatalog(next);
      } catch (e) {
        if (!controller.signal.aborted)
          setCatalogError(e instanceof Error ? e.message : "无法读取插件目录");
      } finally {
        if (catalogRequest.current === controller) {
          catalogRequest.current = null;
          setChecking(false);
        }
      }
    },
    [demoMode],
  );
  useEffect(() => {
    void checkCatalog();
    return () => {
      catalogRequest.current?.abort();
      catalogRequest.current = null;
    };
  }, [checkCatalog]);
  useEffect(
    () => () => {
      importRequest.current?.abort();
      importRequest.current = null;
      commandRequest.current?.abort();
      commandRequest.current = null;
    },
    [],
  );
  async function inspect(file: File) {
    if (demoMode || busy.current || failureRef.current?.outcome === "unconfirmed") return;
    const controller = new AbortController();
    importRequest.current = controller;
    busy.current = true;
    setPending(true);
    updateFailure(null);
    setError("");
    setMessage("");
    try {
      if (file.size > 16 * 1024 * 1024) throw new Error("插件包不能超过 16 MiB");
      const info = await inspectImportedPlugin(file, controller.signal);
      if (controller.signal.aborted) return;
      setConfirmation({ action: "import", file, info });
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "无法读取插件包");
    } finally {
      if (importRequest.current === controller) {
        importRequest.current = null;
        busy.current = false;
        setPending(false);
      }
    }
  }
  function updateFailure(value: PluginCommandFailure | null) {
    failureRef.current = value;
    setFailure(value);
  }
  function continueAfterCheck() {
    if (!busy.current) updateFailure(null);
  }
  function clearRejectedFailure() {
    if (failureRef.current?.outcome === "rejected") updateFailure(null);
  }
  function changeConfirmation(value: Confirmation | null) {
    if (busy.current || (value && failureRef.current?.outcome === "unconfirmed")) return;
    if (value) {
      updateFailure(null);
      setError("");
      setMessage("");
    }
    setConfirmation(value);
  }
  async function perform(operation: PluginCommand) {
    if (demoMode || busy.current || failureRef.current?.outcome === "unconfirmed") return;
    const controller = new AbortController();
    commandRequest.current = controller;
    busy.current = true;
    setPending(true);
    updateFailure(null);
    setError("");
    setMessage("");
    try {
      const result = await requestPluginCommand(operation, controller.signal);
      if (commandRequest.current !== controller) return;
      if (result.outcome !== "confirmed") {
        updateFailure(result);
        return;
      }
      setStatus(result.status);
      setConfirmation(null);
      setGithubOpen(false);
      setMessage({
        install: "插件已安装。",
        import: "插件已安装。",
        "github-install": "插件已安装。",
        update: "插件已更新。",
        enable: "插件已启用。",
        disable: "插件已停用。",
        uninstall: "插件已卸载。",
        rollback: "插件已回滚。",
      }[operation.action]);
      router.refresh();
      if (operation.action === "github-install") void checkCatalog();
    } finally {
      if (commandRequest.current === controller) {
        controller.abort();
        commandRequest.current = null;
        busy.current = false;
        setPending(false);
      }
    }
  }
  const feedback = (
    <PluginCommandFeedback
      failure={failure}
      onContinue={continueAfterCheck}
      focusRecoveryOnMount={!githubOpen && !confirmation}
    />
  );
  const toolbarActions = (
    <div className="plugin-marketplace__actions" role="group" aria-label="目录操作">
      {services && (
        <CollapsibleTrigger
          ref={servicesTrigger}
          render={<VibeButtonSurface variant="text">
            行情与链上服务<VibeIcon name="chevron" still />
          </VibeButtonSurface>}
        />
      )}
      <VibeButton
        disabled={demoMode || blocked}
        onClick={() => {
          updateFailure(null);
          setError("");
          setMessage("");
          setGithubOpen(true);
        }}
      >
        <VibeIcon name="plus" />从 GitHub 安装
      </VibeButton>
      <FileInput
        accept=".tar.gz,application/gzip"
        announcement={() => null}
        className="plugin-marketplace__local-import"
        disabled={demoMode || blocked}
        onReject={() => setError("请选择 .tar.gz 格式的插件包")}
        onValueChange={([file]) => {
          if (file) void inspect(file);
        }}
      >
        <FileInputTrigger id="plugin-marketplace-local-import" render={<VibeButtonSurface>导入本地插件包</VibeButtonSurface>} />
      </FileInput>
      <VibeButton
        disabled={demoMode || checking || pending}
        variant="text"
        onClick={() => void checkCatalog(true)}
      >
        {checking ? "正在刷新…" : "刷新目录"}
      </VibeButton>
    </div>
  );
  return (
    <section
      className="plugin-marketplace"
      aria-label={demoMode ? "插件市场" : undefined}
      aria-labelledby={demoMode ? undefined : "plugin-marketplace-title"}
    >
      <Collapsible
        className="plugin-marketplace__toolbar"
        open={servicesOpen}
        onOpenChange={(open) => {
          setServicesOpen(open);
          if (!open && window.location.hash === "#external-services") {
            window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
          }
        }}
      >
        <header className="plugin-marketplace__toolbar-row">
          {demoMode ? <span>演示模式 · 仅供浏览</span> : (
            <h2 className="plugin-marketplace__title" id="plugin-marketplace-title">插件市场</h2>
          )}
          {toolbarActions}
        </header>
        {services && (
          <CollapsiblePanel keepMounted>
            <ExternalServiceSettings initialStatus={services} />
          </CollapsiblePanel>
        )}
      </Collapsible>
      {error ? (
        <VibeNotice tone="error" role="alert">
          {error}
        </VibeNotice>
      ) : null}
      {message ? (
        <VibeNotice tone="success" role="status">
          {message}
        </VibeNotice>
      ) : null}
      {!githubOpen && !confirmation ? feedback : null}
      <PluginCatalogBrowser
        tzzbEntry={tzzbEntry}
        status={status}
        catalog={catalog}
        catalogError={catalogError}
        checking={checking}
        pending={pending}
        blocked={blocked}
        demoMode={demoMode}
        retry={() => void checkCatalog(true)}
        setConfirmation={changeConfirmation}
        perform={perform}
      />
      <footer className="plugin-marketplace__footer">
        <span>
          插件目录 {status.repository}
          {catalog?.release ? `，目录版本 ${catalog.release}` : ""}
        </span>
        <div className="plugin-marketplace__actions">
          <VibeLink
            href={`https://github.com/${status.repository}/blob/main/docs/operations/plugin-development.md#创建和验证`}
            target="_blank"
            rel="noreferrer"
            variant="text"
          >
            开发与上架插件
          </VibeLink>
          <VibeLink
            href={`https://github.com/${status.repository}/issues`}
            target="_blank"
            rel="noreferrer"
            variant="text"
          >
            问题反馈
          </VibeLink>
        </div>
      </footer>
      {githubOpen ? (
        <GitHubPluginInstallDialog
          pending={pending}
          blocked={needsCheck}
          feedback={feedback}
          onClose={() => {
            if (!busy.current) setGithubOpen(false);
          }}
          onInstall={perform}
          onPreviewChange={clearRejectedFailure}
        />
      ) : null}
      {confirmation ? (
        <PluginConfirmationDialog
          confirmation={confirmation}
          pending={pending}
          blocked={needsCheck}
          feedback={feedback}
          setConfirmation={changeConfirmation}
          perform={perform}
        />
      ) : null}
    </section>
  );
}
