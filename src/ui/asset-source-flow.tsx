"use client";

import {
  useLongbridgePreviewCallback,
  useSourceProviderCatalog,
} from "./asset-source/connection-effects";

import type { LongbridgeConnectionMode } from "@/server/asset-sources/longbridge-connection";
import { VibeIcon } from "@/ui/vibe/vibe-icon";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  assetSourceProvider,
  initialAssetSourceFields,
  type AssetSourceFieldId,
  type AssetSourceProviderDescription,
  type AssetSourceProviderId,
} from "@/domain/asset-source-providers";
import { CHAIN_RPC } from "@/domain/plugin-services";
import { useServiceStatus } from "@/ui/plugin-marketplace/service-settings";
import {
  lockOnUnauthorizedResponse,
  OWNER_SESSION_EXPIRED_MESSAGE,
  readJsonResult,
} from "@/ui/owner-request-lock";
import { VibeButton, VibeLink } from "@/ui/vibe/vibe-button";
import { VibeNotice } from "@/ui/vibe/vibe-notice";

import {
  EVM_CHAINS,
  isEvmProvider,
  type EvmChain,
  type Preview,
  type ProviderSelectionId,
  type Reauthorization,
} from "./asset-source/shared";

import { SourceChooseStep } from "./asset-source/choose-step";
import { SourceConfigureStep } from "./asset-source/configure-step";
import {
  previewDeleteUrl,
  requestEvmPreviews,
  requestSinglePreview,
} from "./asset-source/preview-requests";
import { SourcePreviewStep } from "./asset-source/preview-step";
import {
  EVM_WATCH_WALLET,
  MANUAL_ASSET_SOURCE,
  type FlowStep,
} from "./asset-source/shared";

import { previewBookId, sourceInvestmentBookId } from "@/domain/source-investment-book";
import type { ManualAssetClass } from "@/domain/assets";

export function AssetSourceFlow({ reauthorization, currentDay, initialProvider, accountCounts = {} }: {
  accountCounts?: Record<string, number>;
  reauthorization?: Reauthorization;
  currentDay?: string;
  initialProvider?: AssetSourceProviderId;
}) {
  const router = useRouter();
  const [catalog, setCatalog] = useState<AssetSourceProviderDescription[] | null>(null);
  const providers = catalog ?? [];
  const providerOptions = [
    ...providers.filter((p) => p.id !== "ethereum" && p.id !== "bsc"),
    ...(providers.some((p) => p.id === "ethereum" || p.id === "bsc") ? [EVM_WATCH_WALLET] : []),
    MANUAL_ASSET_SOURCE,
  ];
  const descriptionFor = (id: AssetSourceProviderId) =>
    providers.find((p) => p.id === id) ?? assetSourceProvider(id);

  const isReauthorizing = reauthorization !== undefined;
  const [step, setStep] = useState<FlowStep>(isReauthorizing ? "configure" : "choose");
  const [providerId, setProviderId] = useState<ProviderSelectionId | "">(
    reauthorization?.provider ?? "",
  );
  const [previews, setPreviews] = useState<Preview[]>([]);
  const [chosenChains, setEvmChains] = useState<EvmChain[] | null>(null);
  const [error, setError] = useState("");
  const operationLock = useRef(false);
  const leavingFlow = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const previousChoice = useRef<ProviderSelectionId | null>(null);
  const previousStep = useRef(step);
  const revalidationChains = useRef<EvmChain[] | null>(null);
  const focusConfiguration = useRef(false);
  const [operation, setOperation] = useState<"verify" | "save" | "cancel" | null>(null);
  const [recovery, setRecovery] = useState<"revalidate" | "check" | null>(null);
  const [savedProviders, setSavedProviders] = useState<AssetSourceProviderId[]>([]);
  const [uncertainId, setUncertainId] = useState<string | null>(null);
  const [longbridgeMode, setLongbridgeMode] = useState<LongbridgeConnectionMode>("cli");
  const [longbridgeReady, setLongbridgeReady] = useState(false);
  const [fields, setFields] = useState(initialAssetSourceFields);
  const [manualLabel, setManualLabel] = useState("");
  const [manualClass, setManualClass] = useState<ManualAssetClass | "">("");
  const [fromDay, setFromDay] = useState(currentDay ?? "");
  const newAccount = previews.find(preview => !preview.existingAccount);
  const bookId = reauthorization ? null : providerId === "manual" ?
    sourceInvestmentBookId({kind:"manual", manualAssetClass:manualClass || undefined}) :
    newAccount ? previewBookId(newAccount.provider, newAccount.investmentBookId) : null;
  const enrollment = bookId ? {bookId, fromDay} : undefined;
  const provider =
    providerId && providerId !== "evm" && providerId !== "manual"
      ? (providers.find((p) => p.id === providerId) ?? null)
      : null;
  const selectedProvider =
    provider ??
    (providerId === "evm"
      ? EVM_WATCH_WALLET
      : providerId === "manual"
        ? MANUAL_ASSET_SOURCE
        : null);
  const isEvm = isEvmProvider(providerId);
  const previewUrl =
    reauthorization === undefined
      ? null
      : `/api/asset-sources/${encodeURIComponent(reauthorization.sourceId)}/reauthorize/preview`;
  const confirmUrl =
    reauthorization === undefined
      ? null
      : `/api/asset-sources/${encodeURIComponent(reauthorization.sourceId)}/reauthorize/confirm`;

  const configure = useCallback((id: ProviderSelectionId, provider?: AssetSourceProviderDescription) => {
    setProviderId(id);
    setFromDay(currentDay ?? "");
    setFields(initialAssetSourceFields(provider));
    setError("");
    setStep("configure");
  }, [currentDay]);

  const loadProviders = useCallback((available: AssetSourceProviderDescription[]) => {
    setCatalog(available);
    if (!initialProvider) return;
    const requested = available.find(p => p.id === initialProvider);
    if (!requested) {
      setError("所选插件暂时无法添加账户，请在插件市场检查启用状态，或选择其他账户类型。");
      return;
    }
    const chain = initialProvider === "ethereum" || initialProvider === "bsc";
    if (chain) setEvmChains([initialProvider]);
    configure(chain ? "evm" : initialProvider, requested);
  }, [initialProvider, configure]);

  const { catalogError, retryCatalog } = useSourceProviderCatalog({
    reauthorization, setProviders: loadProviders, setFields,
  });

  const callbackPending = useLongbridgePreviewCallback({
    previewUrl,
    providerId,
    step,
    setProviderId,
    setError,
    setStep,
    setPreviews,
  });
  const pending = operation !== null || callbackPending;

  const services = useServiceStatus(isEvm && step === "configure");
  const availableChains = EVM_CHAINS.filter(chain => providers.some(p => p.id === chain));
  const configuredChains = availableChains.filter(chain => services.data?.[CHAIN_RPC[chain]].configured);
  const evmChains = providerId === "ethereum" || providerId === "bsc"
    ? [providerId]
    : chosenChains ?? (configuredChains.length ? configuredChains : availableChains);
  const missingNodes = evmChains.map(chain => CHAIN_RPC[chain]).filter(key => services.data && !services.data[key].configured);

  useEffect(() => {
    if (previousStep.current === step && !focusConfiguration.current) return;
    previousStep.current = step;
    focusConfiguration.current = false;
    if (step === "choose" && previousChoice.current) {
      document.getElementById(`account-choice-${previousChoice.current}`)?.focus();
    } else if (!document.activeElement?.closest(".asset-source-flow__panel")) {
      heading.current?.focus();
    }
  }, [step]);

  function beginOperation(next: NonNullable<typeof operation>): boolean {
    if (operationLock.current || callbackPending) return false;
    operationLock.current = true;
    setOperation(next);
    setError("");
    return true;
  }

  function endOperation() {
    if (leavingFlow.current) return;
    operationLock.current = false;
    setOperation(null);
  }

  function updateField(id: AssetSourceFieldId, value: string) {
    setFields((current) => ({ ...current, [id]: value }));
  }

  function chooseProvider(id: ProviderSelectionId) {
    previousChoice.current = id;
    configure(id, providers.find(p => p.id === id));
  }

  function leaveFlow(saved = false) {
    leavingFlow.current = true;
    router.push(
      reauthorization === undefined
        ? saved ? "/assets?picker=open" : "/assets"
        : `/asset-sources/${encodeURIComponent(reauthorization.sourceId)}?view=manage`,
    );
  }

  function backToChoice() {
    setProviderId("");
    setFields(initialAssetSourceFields());
    setError("");
    setStep("choose");
  }

  async function startOAuth() {
    if (!beginOperation("verify")) return;
    const signal = AbortSignal.timeout(30_000);
    const endpoint =
      reauthorization === undefined
        ? "/api/asset-sources/longbridge/oauth/start"
        : `/api/asset-sources/${encodeURIComponent(reauthorization.sourceId)}/reauthorize/oauth/start`;
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: longbridgeMode }),
        signal,
      });
      const body = await readJsonResult<{ authorizationUrl?: string; error?: string }>(response);
      if (lockOnUnauthorizedResponse(response)) throw new Error(OWNER_SESSION_EXPIRED_MESSAGE);
      if (!response.ok || !body?.authorizationUrl)
        throw new Error(body?.error ?? "无法开始长桥授权");
      window.location.assign(body.authorizationUrl);
    } catch (caught) {
      setError(
        caught instanceof Error && caught.name === "TimeoutError"
          ? "开始长桥授权超时，请重试授权。"
          : caught instanceof TypeError
          ? "网络连接异常，请重试授权。"
          : caught instanceof Error
            ? caught.message
            : "无法开始长桥授权",
      );
    } finally {
      endOperation();
    }
  }

  async function startSinglePreview() {
    if (!provider) return;
    if (!beginOperation("verify")) return;
    try {
      const endpoint = previewUrl ?? `/api/asset-sources/${provider.route}/preview`;
      const body = await requestSinglePreview({
        endpoint,
        provider,
        providerId,
        longbridgeMode,
        fields,
      });
      setFields(initialAssetSourceFields(provider));
      setPreviews([body]);
      setStep("preview");
    } catch (caught) {
      setError(
        caught instanceof TypeError
          ? "网络连接异常，请重试验证。"
          : caught instanceof Error
            ? caught.message
            : provider.validationError,
      );
    } finally {
      endOperation();
    }
  }

  async function startEvmPreview() {
    const chains = evmChains.filter(chain => availableChains.includes(chain));
    if (chains.length === 0) {
      setError("请至少选择一条 EVM 链");
      return;
    }
    if (!beginOperation("verify")) return;
    try {
      const addresses = fields.addresses
        .split(/\r?\n/)
        .map((value) => value.trim())
        .filter(Boolean);
      // 等待每条链结束，失败时也能清理另一条链已经生成的临时预览。
      const results = await requestEvmPreviews(chains, addresses, previewUrl);
      const successful = results.flatMap((result) =>
        result.status === "fulfilled" ? [result.value] : [],
      );
      const failures = results.filter((result) => result.status === "rejected");
      if (failures.length > 0) {
        const cleanup = await Promise.allSettled(
          successful.map(async (current) => {
            const response = await fetch(previewDeleteUrl(current, previewUrl, descriptionFor(current.provider).route), {
              method: "DELETE",
              signal: AbortSignal.timeout(30_000),
            });
            if (lockOnUnauthorizedResponse(response))
              throw new Error(OWNER_SESSION_EXPIRED_MESSAGE);
            if (!response.ok) throw new Error("临时预览清理失败");
          }),
        );
        const expired = [...failures, ...cleanup].some(
          (result) =>
            result.status === "rejected" &&
            result.reason instanceof Error &&
            result.reason.message === OWNER_SESSION_EXPIRED_MESSAGE,
        );
        const reason = failures[0].reason;
        setError(
          expired
            ? OWNER_SESSION_EXPIRED_MESSAGE
            : reason instanceof TypeError
              ? "网络连接异常，请重试验证。"
              : reason instanceof Error
                ? reason.message
                : "EVM 公开地址验证失败",
        );
        if (!expired && cleanup.some((result) => result.status === "rejected")) {
          setError(
            "验证未完成，部分临时预览未能清理，将在 10 分钟内失效；尚未保存账户，可重新验证。",
          );
        }
        return;
      }
      setPreviews(successful);
      setStep("preview");
    } catch {
      setError("网络连接异常，请重试验证。");
    } finally {
      endOperation();
    }
  }

  async function start() {
    if (providerId === "manual") {
      setError("");
      setStep("preview");
      return;
    }
    if (isEvm) {
      await startEvmPreview();
      return;
    }
    await startSinglePreview();
  }

  function confirmationFailed(
    body: { error?: string; code?: string } | null,
    fallback: string,
    current?: Preview,
  ) {
    if (body?.code === "preview-unavailable" || body?.code === "scope-changed") {
      setRecovery("revalidate");
    } else if (body?.code === "preview-busy") {
      setRecovery("check");
      setUncertainId(current?.id ?? null);
    }
    setError(body?.error ?? fallback);
  }

  function confirmationUnknown(current?: Preview) {
    setRecovery("check");
    setUncertainId(current?.id ?? null);
    setError("尚未确认账户是否保存。请先核对账户，避免重复保存。");
  }

  async function confirmManualAsset() {
    const signal = AbortSignal.timeout(30_000);
    const response = await fetch("/api/asset-sources/manual", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label: manualLabel, manualAssetClass: manualClass, enrollment }),
      signal,
    });
    if (lockOnUnauthorizedResponse(response)) {
      setError(OWNER_SESSION_EXPIRED_MESSAGE);
      return;
    }
    const body = await readJsonResult<{ error?: string; ok?: boolean }>(response);
    signal.throwIfAborted();
    if (response.status >= 500 || (response.ok && body?.ok !== true)) {
      confirmationUnknown();
      return;
    }
    if (!response.ok) {
      setError(body?.error ?? "未能创建账户，请重试。");
      return;
    }
    leaveFlow(true);
    router.refresh();
  }

  async function confirmPreviews() {
    const remaining = [...previews];
    for (const current of previews) {
      const description = descriptionFor(current.provider);
      const signal = AbortSignal.timeout(30_000);
      const response = await fetch(
        confirmUrl ?? `/api/asset-sources/${description.route}/confirm`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: current.id,
            provider: current.provider,
            existingAccount: current.existingAccount,
            enrollment: current.existingAccount ? undefined : enrollment,
            walletSelection: current.walletAssets?.filter(asset => asset.followed).map(asset => asset.sourceAsset),
          }),
          signal,
        },
      );
      if (lockOnUnauthorizedResponse(response)) {
        setError(OWNER_SESSION_EXPIRED_MESSAGE);
        return;
      }
      const body = await readJsonResult<{ error?: string; code?: string; ok?: boolean }>(response);
      signal.throwIfAborted();
      if (response.status >= 500 || (response.ok && body?.ok !== true)) {
        confirmationUnknown(current);
        return;
      }
      if (!response.ok) {
        confirmationFailed(body, `保存 ${description.label} 账户失败`, current);
        return;
      }
      remaining.shift();
      setSavedProviders((saved) => [...saved, current.provider]);
      setPreviews([...remaining]);
    }
    leaveFlow(true);
    router.refresh();
  }

  async function confirm() {
    if (recovery !== null || !beginOperation("save")) return;
    try {
      if (providerId === "manual") await confirmManualAsset();
      else await confirmPreviews();
    } catch {
      // 已收到成功响应的链已从 previews 移除；中断的请求不能当作未保存。
      confirmationUnknown();
    } finally {
      endOperation();
    }
  }

  async function cancelPreview(revalidate = false) {
    if (recovery === "check" || !beginOperation("cancel")) return;
    if (revalidate && isEvm && revalidationChains.current === null) {
      revalidationChains.current = previews.map(({ provider }) => provider as EvmChain);
    }
    try {
      // 成功取消的项立即移除，后续失败时不会再次确认已经取消的预览。
      for (const current of previews) {
        const response = await fetch(previewDeleteUrl(current, previewUrl, descriptionFor(current.provider).route), {
          method: "DELETE",
          signal: AbortSignal.timeout(30_000),
        });
        if (lockOnUnauthorizedResponse(response)) {
          setError(OWNER_SESSION_EXPIRED_MESSAGE);
          return;
        }
        if (!response.ok) {
          setError("未能取消临时预览，请重试取消。已保存的账户会保留。");
          return;
        }
        setPreviews((remaining) => remaining.filter(({ id }) => id !== current.id));
      }
      if (revalidate) {
        if (isEvm && !isReauthorizing) setEvmChains(revalidationChains.current ?? []);
        if (!isEvm) setFields(initialAssetSourceFields(provider ?? undefined));
        revalidationChains.current = null;
        setRecovery(null);
        setUncertainId(null);
        focusConfiguration.current = true;
        setStep("configure");
      } else {
        leaveFlow(savedProviders.length > 0);
        router.refresh();
      }
    } catch {
      setError("网络连接异常，取消尚未完成，请重试取消。已保存的账户会保留。");
    } finally {
      endOperation();
    }
  }

  const ready =
    providerId === "longbridge"
      ? longbridgeReady
      : providerId === "manual"
        ? manualLabel.trim() !== ""
        : selectedProvider !== null &&
          selectedProvider.fields.every((field) => (fields[field.id] ?? "").trim().length > 0) &&
          (!isEvm || (evmChains.length > 0 && !!services.data && !missingNodes.length));
  const configuring = step === "configure";
  const choosing = step === "choose";
  const catalogIssue = (choosing || (configuring && selectedProvider === null)) && catalogError;
  const canEdit = step === "preview" && !recovery && !savedProviders.length;
  const platform = providerId === "longbridge" ? "长桥" : selectedProvider?.label;
  const title = choosing ? "添加账户" : step === "preview"
    ? isReauthorizing ? "确认更新" : "确认账户"
    : reauthorization
      ? `${isEvm ? "管理公开地址" : "重新授权"} · ${reauthorization.sourceLabel}`
      : platform ?? "添加账户";
  const startLabel = pending
    ? "正在校验…"
    : providerId === "longbridge"
      ? "连接并预览"
      : providerId === "manual"
        ? "下一步"
        : providerId === "evm"
          ? EVM_WATCH_WALLET.startLabel
          : (provider?.startLabel ?? "验证只读授权");

  return (
    <section className="asset-source-flow" aria-labelledby="account-flow-title">
      <header className="account-flow-header">
        {choosing ? (
          <VibeLink shape="square" href="/assets" aria-label="返回资产">
            <VibeIcon name="arrow-left" />
          </VibeLink>
        ) : (configuring && !isReauthorizing) || canEdit ? (
          <VibeButton
            type="button" shape="square" disabled={pending}
            aria-label={configuring ? "返回账户类型" : "返回填写"}
            onClick={() => configuring ? backToChoice() : void cancelPreview(true)}
          ><VibeIcon name="arrow-left" /></VibeButton>
        ) : null}
        <h1 ref={heading} id="account-flow-title" tabIndex={-1}>{title}</h1>
        {choosing && <VibeLink variant="text" size="compact" href="/settings?view=plugins">
          <VibeIcon name="plugin" still />插件市场
        </VibeLink>}
      </header>

      {error && <VibeNotice role="alert" tone="error">{error}</VibeNotice>}
      {catalogIssue && <VibeNotice role="alert" tone="error" actions={catalogIssue !== OWNER_SESSION_EXPIRED_MESSAGE &&
        <VibeButton type="button" variant="text" onClick={retryCatalog}>重试</VibeButton>
      }>{catalogIssue}</VibeNotice>}

      {choosing && (!catalog && !catalogIssue
        ? <p role="status">正在读取账户类型…</p> :
        <SourceChooseStep
          providerOptions={providerOptions}
          accountCounts={accountCounts}
          chooseProvider={chooseProvider}
        />
      )}

      {configuring && selectedProvider === null && (
        !catalogIssue ? <p role="status">正在读取账户配置…</p> :
          <VibeButton onClick={() => leaveFlow()} type="button" variant="text">
            {isReauthorizing ? "返回账户设置" : "返回资产"}
          </VibeButton>
      )}

      {configuring && selectedProvider !== null && (
        <SourceConfigureStep
          providerId={providerId}
          isEvm={isEvm}
          pending={pending}
          reauthorization={reauthorization}
          longbridgeMode={longbridgeMode}
          setLongbridgeMode={setLongbridgeMode}
          setLongbridgeReady={setLongbridgeReady}
          startOAuth={startOAuth}
          manualLabel={manualLabel}
          setManualLabel={setManualLabel}
          services={services}
          missingNodes={missingNodes}
          selectedProvider={selectedProvider}
          updateField={updateField}
          fields={fields}
          isReauthorizing={isReauthorizing}
          providers={providers}
          descriptionFor={descriptionFor}
          evmChains={evmChains}
          setEvmChains={setEvmChains}
          leaveFlow={() => leaveFlow()}
          ready={ready}
          start={start}
          startLabel={startLabel}
        />
      )}

      {step === "preview" ? (
        <SourcePreviewStep
          manualClass={manualClass}
          onManualClass={setManualClass}
          bookId={bookId}
          fromDay={fromDay}
          currentDay={currentDay}
          onFromDay={setFromDay}
          providerId={providerId}
          savedProviders={savedProviders}
          manualLabel={manualLabel}
          walletAddresses={isEvm ? fields.addresses : undefined}
          previews={previews}
          onWalletToggle={(id, key) => setPreviews(current => current.map(item => item.id !== id ? item : {
            ...item,
            walletAssets: item.walletAssets?.map(asset => asset.sourceAsset === key
              ? { ...asset, followed: !asset.followed } : asset),
          }))}
          descriptionFor={descriptionFor}
          recovery={recovery}
          uncertainId={uncertainId}
          pending={pending}
          cancelPreview={cancelPreview}
          operation={operation}
          reauthorization={reauthorization}
          confirm={confirm}
          isReauthorizing={isReauthorizing}
        />
      ) : null}
    </section>
  );
}
