"use client";

import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import { useEffect, useState } from "react";
import { MAX_CONTEXT_MESSAGES, type HistoryChoice, type ModelSelection, type ModelService } from "@/shared/assistant";
import { VibeButton, VibeButtonSurface, VibeLink } from "../vibe/vibe-button";
import { VibeCheckbox } from "../vibe/vibe-choice-control";
import { VibeSearchField } from "../vibe/vibe-field";
import { VibeIcon } from "../vibe/vibe-icon";
import { assistantRequest, requestError } from "./request";

export function serviceIcon(url: string) {
  return /^https?:\/\/(127\.|localhost[:/]|\[::1\])/.test(url) ? "computer" : "server";
}

export function ModelEntry({ model, selected, choose }: { model: string; selected: boolean; choose(): void }) {
  return <VibeButton className="assistant-model-entry" type="button" variant="text" size="compact"
    aria-current={selected || undefined} onClick={choose} title={model}>
    <span>{model}</span>{selected && <VibeIcon name="check" still />}
  </VibeButton>;
}

type ListResult = { models: string[]; error?: string };

function ModelGroup({ service, model, query, choose }: {
  service: ModelService;
  model?: string;
  query: string;
  choose(value: string): void;
}) {
  const [result, setResult] = useState<ListResult>();
  const [retry, refresh] = useState(0);
  const { revision, baseURL } = service;
  useEffect(() => {
    const controller = new AbortController();
    setResult(undefined);
    assistantRequest<ListResult>("models", "POST", { revision, baseURL }, controller.signal)
      .then(value => { if (!controller.signal.aborted) setResult(value); })
      .catch(error => { if (!controller.signal.aborted) setResult({ models: [], error: requestError(error) }); });
    return () => controller.abort();
  }, [revision, baseURL, retry]);

  // 某些网关不提供 /models，保存的手填 ID 和本会话选择仍可用。
  const models = [...new Set([service.model, ...(model ? [model] : []), ...(result?.models ?? [])])];
  const matches = service.name.toLowerCase().includes(query) ? models : models.filter(value => value.toLowerCase().includes(query));
  if (!matches.length && result) return null;
  return <section aria-label={service.name}>
    <div className="assistant-model-group">
      <VibeIcon name={serviceIcon(baseURL)} still /><span title={service.name}>{service.name}</span>
      {!result && <span role="status">读取中…</span>}
      {result?.error && <VibeButton size="compact" type="button" variant="text" title={result.error}
        aria-label={"重新获取 " + service.name + " 的模型"} onClick={() => refresh(value => value + 1)}>
        列表不可用<VibeIcon name="refresh" still />
      </VibeButton>}
    </div>
    {matches.map(value => <ModelEntry key={value} model={value} selected={model === value} choose={() => choose(value)} />)}
  </section>;
}

export function ModelPicker({ services, selection, choose, settingsHref, disabled, compact }: {
  services: ModelService[];
  selection?: ModelSelection;
  choose(selection: ModelSelection): void;
  settingsHref: string;
  disabled: boolean;
  compact: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const current = services.find(item => item.version === selection?.version);
  const label = current && selection ? current.name + " / " + selection.model : "选择模型";
  function toggle(value: boolean) {
    setOpen(value);
    if (!value) setQuery("");
  }

  return <Popover open={open && !disabled} onOpenChange={toggle}>
    <PopoverTrigger render={<VibeButtonSurface type="button" variant="text" size="compact" disabled={disabled}
      className="assistant-model-picker" title={label} aria-label={current ? "选择模型，" + label : label}>
      {current && selection ? <>
        <span>{current.name}</span><span aria-hidden="true">/</span><span>{selection.model}</span>
      </> : <span>选择模型</span>}
      <VibeIcon name="chevron" still />
    </VibeButtonSurface>} />
    <PopoverContent className="assistant-model-menu" data-compact={compact || undefined} aria-label="选择模型"
      anchor="#assistant-composer" side="top" align="start" sideOffset={8} collisionPadding={12}
      onKeyDown={event => { if (event.key === "Escape") event.stopPropagation(); }}>
      <VibeSearchField fieldId="assistant-model-search" hideLabel label="搜索模型或服务" placeholder="搜索模型或服务"
        value={query} onValueChange={setQuery} />
      <div className="assistant-model-groups">
        {open && services.map(service => <ModelGroup key={service.version} service={service}
          model={service.version === selection?.version ? selection.model : undefined} query={query.trim().toLowerCase()}
          choose={model => { choose({ version: service.version, model }); toggle(false); }} />)}
        <p className="assistant-hint" role="status">没有匹配的模型或服务</p>
      </div>
      <VibeLink variant="text" href={settingsHref} size="compact" onNavigate={() => toggle(false)}>
        <VibeIcon name="settings" still />管理模型服务
      </VibeLink>
    </PopoverContent>
  </Popover>;
}

export function HistoryConsent({ service, cancel, send }: {
  service: ModelService;
  cancel(): void;
  send(choice: HistoryChoice): void;
}) {
  const [include, setInclude] = useState(false);
  return <section className="assistant-consent" aria-label="首次发送给其他服务">
    <h2><VibeIcon name={serviceIcon(service.baseURL)} still />发送给 {service.name}？</h2>
    <p>本次问题、长期偏好和相关查询结果会发给 {service.name}。默认不发送之前的对话。</p>
    <div className="assistant-row">
      <label><VibeCheckbox checked={include} onCheckedChange={value => setInclude(value === true)} />本次附带最近最多 {MAX_CONTEXT_MESSAGES} 条消息的文字</label>
      <div className="assistant-actions">
        <VibeButton type="button" variant="text" size="compact" onClick={cancel}>取消</VibeButton>
        <VibeButton type="button" variant="primary" size="compact" onClick={() => send(include ? "include" : "omit")}>确认发送</VibeButton>
      </div>
    </div>
  </section>;
}
