"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { PLUGIN_SERVICES, type PluginService } from "@/domain/plugin-services";
import type { ExternalServiceConfigurationStatus, ExternalServiceConnectionStatus } from "@/server/ports";
import { requestExternalServiceSave, requestExternalServiceStatus } from "@/ui/external-service-requests";
import { formatShanghaiDateTime } from "@/ui/shanghai-date-time";
import { useSettingDisclosure } from "@/ui/use-setting-disclosure";
import { VibeButton } from "@/ui/vibe/vibe-button";
import { VibeDialog } from "@/ui/vibe/vibe-dialog";
import { VibeField } from "@/ui/vibe/vibe-field";
import { VibeNotice } from "@/ui/vibe/vibe-notice";

export function useServiceStatus(enabled: boolean) {
  const [data, setData] = useState<ExternalServiceConfigurationStatus | null>(null);
  const [error, setError] = useState("");
  const [request, setRequest] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setData(null);
    setError("");
    void requestExternalServiceStatus(controller.signal).then(
      result => { if (!controller.signal.aborted) setData(result); },
      reason => { if (!controller.signal.aborted) setError(reason.message); },
    );
    return () => controller.abort();
  }, [enabled, request]);
  function update(service: PluginService, status: ExternalServiceConnectionStatus) {
    setData(current => current && { ...current, [service]: status });
  }
  return { data, error, update, reload: () => setRequest(value => value + 1) };
}

export function PluginServiceButton({ service, disabled, onOpen, onClose, label, variant = "text", catalog }: {
  service: PluginService;
  disabled?: boolean;
  onOpen?(): void;
  onClose?(): void;
  label?: string;
  catalog?: ReturnType<typeof useServiceStatus>;
  variant?: "text" | "outline";
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const { pluginId, field, title } = PLUGIN_SERVICES[service];
  const replace = catalog?.data?.[service].configured;
  const [open, setOpen] = useSettingDisclosure(catalog && !disabled ? `plugin-${pluginId}` : undefined, trigger);
  const [selected, setSelected] = useState(service);
  const [edit, setEdit] = useState(false);
  return <>
    <VibeButton
      type="button"
      ref={trigger}
      variant={variant}
      aria-label={label ?? (replace ? `更换 ${field}` : `${title}设置`)}
      disabled={disabled}
      onClick={() => { onOpen?.(); setEdit(!!replace); setOpen(true); }}
    >{label ?? (replace ? "更换" : "设置")}</VibeButton>
    {open && <PluginServiceDialog
      key={selected}
      service={selected}
      catalog={catalog}
      edit={selected === service && edit}
      onPriceSettings={() => setSelected("coinGecko")}
      onClose={() => { setOpen(false); setEdit(false); setSelected(service); onClose?.(); }}
    />}
  </>;
}

function PluginServiceDialog({ service, onPriceSettings, onClose, catalog, edit }: {
  catalog?: ReturnType<typeof useServiceStatus>;
  edit: boolean;
  service: PluginService;
  onPriceSettings(): void;
  onClose(): void;
}) {
  const { title, field } = PLUGIN_SERVICES[service];
  const standalone = useServiceStatus(!catalog);
  const { data, error: readError, reload } = catalog ?? standalone;
  const [saved, setSaved] = useState<ExternalServiceConnectionStatus | null>(null);
  const [editing, setEditing] = useState(edit);
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState(false);
  const [needsCheck, setNeedsCheck] = useState(false);
  const [error, setError] = useState("");
  const [checked, setChecked] = useState<ExternalServiceConnectionStatus | null>(null);
  const busy = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const status = saved ?? data?.[service];
  const showField = !!status && (editing || !status.configured);

  useEffect(() => {
    if (showField) input.current?.focus();
  }, [showField]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = input.current?.value.trim();
    if (busy.current || needsCheck || !value) return;
    busy.current = true;
    setPending(true);
    setError("");
    setChecked(null);
    try {
      const result = await requestExternalServiceSave({ service, value });
      if (result.outcome !== "confirmed") {
        setNeedsCheck(result.outcome === "unconfirmed");
        setError(result.message);
        return;
      }
      if (input.current) input.current.value = "";
      setSaved(result.status);
      catalog?.update(service, result.status);
      setEditing(false);
      setDirty(false);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  async function check() {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    try {
      const current = await requestExternalServiceStatus();
      setChecked(current[service]);
      catalog?.update(service, current[service]);
      setNeedsCheck(false);
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "无法核对保存结果，请重试。");
    } finally {
      busy.current = false;
      setPending(false);
    }
  }

  return <VibeDialog
    title={title}
    titleId={`plugin-service-${service}`}
    className="plugin-service"
    dirty={dirty}
    pending={pending}
    onClose={onClose}
    onSubmit={showField ? save : undefined}
    actions={requestClose => <>
      {service !== "coinGecko" && !dirty && <VibeButton type="button" variant="text" disabled={pending} onClick={onPriceSettings}>
        CoinGecko 行情设置
      </VibeButton>}
      <VibeButton type="button" variant={showField || readError ? "text" : "outline"} disabled={pending} onClick={requestClose}>
        {showField ? "取消" : "关闭"}
      </VibeButton>
      {readError ? <VibeButton type="button" onClick={reload}>重试</VibeButton>
        : needsCheck ? <VibeButton type="button" variant="primary" disabled={pending} onClick={check}>
          {pending ? "正在核对…" : "核对状态"}
        </VibeButton>
        : showField ? <VibeButton type="submit" variant="primary" disabled={pending || !dirty}>
          {pending ? "正在验证…" : "保存并验证"}
        </VibeButton>
        : null}
    </>}
  >
    {readError ? <VibeNotice tone="error" role="alert">{readError}</VibeNotice>
      : !status ? <p role="status">正在读取配置…</p>
      : showField ? <VibeField
        ref={input} fieldId={`plugin-service-value-${service}`} label={field}
        disabled={pending} required type="password" autoComplete="new-password"
        placeholder={service === "coinGecko" ? "粘贴 Demo API 密钥" : "https://…"}
        onChange={event => setDirty(!!event.currentTarget.value.trim())}
      /> : <div className="plugin-service__status">
        <div><strong>{field}</strong><p role="status">
          {status.verifiedAt ? `已验证 · ${formatShanghaiDateTime(status.verifiedAt)}` : "已配置"}
        </p></div>
        <VibeButton type="button" variant="text" onClick={() => setEditing(true)}>更换</VibeButton>
      </div>}
    {service === "coinGecko" && showField && <p className="vibe-dialog__copy">行情与观察钱包共用这一份密钥。</p>}
    {service === "coinGecko" && saved && !editing && <p className="vibe-dialog__copy">刷新资产后更新钱包估值。</p>}
    {checked && <VibeNotice tone="info" role="status">
      {checked.verifiedAt ? `最近验证于 ${formatShanghaiDateTime(checked.verifiedAt)}。` : checked.configured ? "当前已配置。" : "当前未配置。"}
      请核对后再决定是否重新保存。
    </VibeNotice>}
    {error && <VibeNotice tone="error" role="alert">{error}</VibeNotice>}
  </VibeDialog>;
}
