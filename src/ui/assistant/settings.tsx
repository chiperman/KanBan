"use client";

import { useEffect, useRef, useState } from "react";
import { Slider, SliderControl, SliderTrack, SliderIndicator, SliderThumb } from "@ui-sdk/react/slider";
import { DEFAULT_TEMPERATURE, type ModelService } from "@/shared/assistant";
import { VibeButton, VibeLink } from "../vibe/vibe-button";
import { VibeField } from "../vibe/vibe-field";
import { VibeIcon } from "../vibe/vibe-icon";
import { VibeNotice } from "../vibe/vibe-notice";
import { ModelEntry, serviceIcon } from "./model-picker";
import { ASSISTANT_CHANGED, assistantRequest, requestError } from "./request";

type Notice = { tone: "error" | "success"; text: string };
type Confirm = "remove" | { next?: ModelService };
type Action = "save" | "default" | "remove";

function values(service?: ModelService) {
  return {
    name: service?.name ?? "", baseURL: service?.baseURL ?? "", model: service?.model ?? "",
    apiKey: "", removeKey: false, temperature: service?.temperature ?? DEFAULT_TEMPERATURE,
  };
}

export function ModelSettings({ initial }: { initial: ModelService[] }) {
  const [providers, setProviders] = useState(initial);
  const [saved, setSaved] = useState(() => initial.find(item => item.isDefault));
  const [form, setForm] = useState(() => values(saved));
  const [options, setOptions] = useState<string[]>([]);
  const [expanded, expand] = useState(false);
  const [advanced, showAdvanced] = useState(false);
  const [busy, setBusy] = useState<Action | "read" | null>(null);
  const [notice, setNotice] = useState<Notice>();
  const [problem, setProblem] = useState("");
  const [confirm, setConfirm] = useState<Confirm>();
  const discovery = useRef<AbortController | null>(null);
  const { name, baseURL, model, apiKey, temperature, removeKey } = form;
  const changedURL = saved?.hasKey && saved.baseURL !== baseURL.trim();
  const keep = saved?.hasKey && !changedURL && !removeKey;
  const connection = {
    revision: saved?.revision ?? null, baseURL, apiKey: apiKey.trim() || (keep ? undefined : null),
  };
  const original = values(saved);
  const dirty = (Object.keys(original) as (keyof typeof original)[]).some(key => original[key] !== form[key]);
  const valid = !!(name.trim() && model.trim() && baseURL.trim());
  const single = options.length === 1 && options[0] === model;
  const matches = options.includes(model) ? options : options.filter(value => value.toLowerCase().includes(model.trim().toLowerCase()));
  const keyError = problem.includes("API Key");
  const saving = !!busy && busy !== "read";
  useEffect(() => () => discovery.current?.abort(), []);

  function clearList() {
    discovery.current?.abort();
    discovery.current = null;
    setBusy(null);
    setOptions([]);
    setProblem("");
    expand(false);
  }

  function edit(patch: Partial<typeof form>) {
    if ("baseURL" in patch || "apiKey" in patch || "removeKey" in patch) clearList();
    setForm({ ...form, ...patch });
    setNotice(undefined);
    setConfirm(undefined);
  }

  function select(next?: ModelService) {
    clearList();
    setSaved(next);
    setForm(values(next));
    setNotice(undefined);
    setConfirm(undefined);
    showAdvanced(false);
  }

  function choose(next?: ModelService) {
    if (saving || next?.version === saved?.version) return;
    if (dirty) setConfirm({ next });
    else select(next);
  }

  async function discover() {
    if (!baseURL.trim() || busy) return;
    const controller = new AbortController();
    discovery.current = controller;
    setBusy("read");
    setConfirm(undefined);
    setNotice(undefined);
    setProblem("");
    try {
      const result = await assistantRequest<{ models: string[]; baseURL: string }>("models", "POST", connection, controller.signal);
      if (controller.signal.aborted) return;
      const only = result.models.length === 1 ? result.models[0] : "";
      setForm(previous => ({ ...previous, baseURL: result.baseURL, model: previous.model || only }));
      setOptions(result.models);
      expand(!only || !!model && model !== only);
    } catch (error) {
      if (!controller.signal.aborted) setProblem(requestError(error));
    } finally {
      if (discovery.current === controller) { discovery.current = null; setBusy(null); }
    }
  }

  async function save(action: Action) {
    if (busy || (action !== "remove" && !valid)) return;
    setBusy(action);
    setNotice(undefined);
    setProblem("");
    try {
      const removing = action === "remove";
      const { providers: updated, version } = await assistantRequest<{ providers: ModelService[]; version: string | null }>(
        "settings", removing ? "DELETE" : "PUT", removing ? { revision: saved?.revision }
          : { ...connection, name, model, temperature, makeDefault: action === "default" },
      );
      const next = updated.find(item => version ? item.version === version : item.isDefault);
      setProviders(updated);
      setSaved(next);
      setForm(values(next));
      if (removing) { clearList(); showAdvanced(false); }
      expand(false);
      if (action === "default" && !next?.isDefault) {
        setNotice({ tone: "error", text: "默认服务未更改，请核对左侧的默认标记后重试。" });
      } else {
        setNotice({ tone: "success", text: removing ? "服务已移除，历史会话已保留。" :
          action === "default" ? "已设为新对话默认服务。" : "模型服务已保存。" });
      }
      window.dispatchEvent(new Event(ASSISTANT_CHANGED));
    } catch (error) {
      setNotice({ tone: "error", text: requestError(error) });
    } finally {
      setConfirm(undefined);
      setBusy(null);
    }
  }

  return <section className="assistant-settings assistant-services" aria-labelledby="assistant-settings-title">
    <aside>
      <div className="assistant-row">
        <h2 id="assistant-settings-title">模型服务</h2>
        <VibeButton type="button" variant="text" size="compact" onClick={() => choose()} disabled={saving || !saved}>
          <VibeIcon name="plus" still />添加服务
        </VibeButton>
      </div>
      <div className="assistant-service-list">
        {providers.map(service => <VibeButton key={service.version} type="button" variant="text"
          aria-current={service.version === saved?.version || undefined} disabled={saving} onClick={() => choose(service)}>
          <VibeIcon name={serviceIcon(service.baseURL)} still /><span title={service.name}>{service.name}</span>
          {service.isDefault && <small>新对话默认</small>}
        </VibeButton>)}
        {!saved && <VibeButton variant="text" type="button" aria-current="true"
          onClick={() => document.getElementById("assistant-service-name")?.focus()}>
          <VibeIcon name="plus" still /><span>新服务</span>
        </VibeButton>}
      </div>
      <div className="assistant-service-notes">
        <p><VibeIcon name="lock" still />每个服务的密钥单独加密保存。更改地址时不会沿用旧密钥。</p>
        <p><VibeIcon name="assistant" still />问题、长期偏好和查询结果会发给所选服务。切换服务时，可以选择是否附带历史。</p>
      </div>
      <VibeLink href="/conversations" variant="text" size="compact">打开会话<VibeIcon name="arrow-up-right" still /></VibeLink>
    </aside>
    <form autoComplete="off" onSubmit={event => { event.preventDefault(); if (!confirm) void save("save"); }}>
      <VibeField fieldId="assistant-service-name" label="服务名称" value={name} required maxLength={48}
        placeholder="给这个服务取一个容易辨认的名字" disabled={saving} onChange={event => edit({ name: event.target.value })} />
      <VibeField fieldId="assistant-base-url" label="服务地址" placeholder="输入兼容 OpenAI 的 API 基础地址"
        value={baseURL} type="url" autoComplete="off" spellCheck={false} required disabled={saving} maxLength={1024}
        onChange={event => edit({ baseURL: event.target.value, apiKey: "", removeKey: false, model: "" })} />
      <div>
        <div className="assistant-inline-field">
          <VibeField fieldId="assistant-key" label="API Key（可选）" type="password" autoComplete="new-password"
            value={apiKey} placeholder={keep ? "已加密保存，留空保留原密钥" : "免密服务可留空"}
            disabled={saving} maxLength={4096} aria-invalid={keyError || undefined}
            onChange={event => edit({ apiKey: event.target.value })} />
          {saved?.hasKey && !changedURL && !apiKey && <div className="assistant-field-actions">
            <VibeButton variant="text" size="compact" type="button" disabled={saving} onClick={() => edit({ removeKey: !removeKey })}>
              {removeKey ? "撤销移除" : "移除密钥"}
            </VibeButton>
          </div>}
        </div>
        {changedURL && <p className="assistant-hint">更换地址后，原密钥不会随请求发送。</p>}
        {keyError && <p className="assistant-field-error" role="alert">{problem}</p>}
      </div>
      <div>
        <div className="assistant-inline-field">
          <VibeField fieldId="assistant-model" label="默认模型" placeholder="输入模型 ID 或获取列表"
            value={model} disabled={saving} required maxLength={256} spellCheck={false} autoComplete="off"
            aria-controls={expanded ? "assistant-model-results" : undefined}
            onKeyDown={event => { if (event.key === "Escape" && expanded) { event.preventDefault(); expand(false); } }}
            onChange={event => { edit({ model: event.target.value }); expand(!!options.length); }} />
          <div className="assistant-field-actions">
            {!options.length ? <VibeButton type="button" variant="text" size="compact" disabled={!!busy || !baseURL.trim()}
              onClick={() => void discover()}>{busy === "read" ? "正在获取…" : problem ? "重新获取" : "获取模型"}</VibeButton> : <>
              {single ? <span role="status"><VibeIcon name="check" still />1 个模型</span> :
                <VibeButton type="button" variant="text" size="compact" shape="square" disabled={saving}
                  aria-expanded={expanded} aria-label={expanded ? "收起模型" : "展开模型"} onClick={() => expand(!expanded)}>
                  <VibeIcon name="chevron" still />
                </VibeButton>}
              <VibeButton type="button" variant="text" size="compact" shape="square" aria-label="重新获取模型"
                title="重新获取模型" aria-busy={busy === "read"} disabled={!!busy} onClick={() => void discover()}>
                <VibeIcon name="refresh" still />
              </VibeButton>
            </>}
          </div>
        </div>
        {problem && !keyError && <p className="assistant-field-error" role="alert">{problem}</p>}
        {expanded && !single && !saving && <div className="assistant-model-results" id="assistant-model-results" role="group" aria-label="可用模型">
          {matches.map(value => <ModelEntry key={value} model={value} selected={model === value}
            choose={() => { edit({ model: value }); expand(false); }} />)}
          {!matches.length && <div className="assistant-row">
            <p className="assistant-hint">没有匹配项，可直接使用填写的 ID。</p>
            <VibeButton type="button" variant="text" size="compact" onClick={() => edit({ model: "" })}>显示全部</VibeButton>
          </div>}
        </div>}
      </div>
      <div className="assistant-advanced">
        <VibeButton type="button" variant="text" size="compact" aria-expanded={advanced} onClick={() => showAdvanced(!advanced)}>
          <VibeIcon name="chevron" still />高级设置
        </VibeButton>
        {advanced && <div>
          <div className="assistant-row"><strong>温度</strong><span>{temperature.toFixed(1)}</span></div>
          <Slider aria-label="温度" min={0} max={2} step={0.1} value={temperature} disabled={saving}
            onValueChange={value => edit({ temperature: Number(value) })}>
            <SliderControl className="assistant-range">
              <SliderTrack className="assistant-track">
                <SliderIndicator className="assistant-fill" />
                <SliderThumb className="assistant-thumb" aria-label="调整温度" />
              </SliderTrack>
            </SliderControl>
          </Slider>
          <p>越低回答越稳定，越高表达越多样。默认 {DEFAULT_TEMPERATURE}。</p>
          <p>服务地址从运行 KanBan 的电脑访问。模型需支持 Chat Completions、工具调用和流式输出。网关可能转发请求并产生费用。</p>
          <p>公开行情查询会向相应的行情服务发送证券代码。新增、更正或作废记录都需在卡片上确认。</p>
        </div>}
      </div>
      {baseURL.startsWith("http://") && serviceIcon(baseURL) !== "computer" &&
        <VibeNotice tone="warning">内网 HTTP 会明文传输密钥和对话。请只在可信网络使用，优先选择 HTTPS。</VibeNotice>}
      {notice?.tone === "error" && <VibeNotice tone="error" role="alert">{notice.text}</VibeNotice>}
      {confirm ? <VibeNotice tone="warning" actions={<>
        <VibeButton type="button" variant="outline" disabled={saving} onClick={() => setConfirm(undefined)}>取消</VibeButton>
        <VibeButton type="button" variant="outline" tone="danger" disabled={saving}
          onClick={() => confirm === "remove" ? void save("remove") : select(confirm.next)}>
          {confirm === "remove" ? "确认移除" : "放弃修改"}
        </VibeButton>
      </>}>{confirm === "remove" ? "移除“" + saved?.name + "”和它的密钥？历史会话会保留。" : "此服务有未保存的修改，切换后会丢失。"}</VibeNotice> :
        <div className="assistant-actions assistant-service-footer">
          <VibeButton type="submit" variant="primary" disabled={!!busy || !valid}>
            {busy === "save" ? "保存中…" : saved ? "保存设置" : "添加并保存"}
          </VibeButton>
          {notice?.tone === "success" && <span className="assistant-saved" role="status">
            <VibeIcon name="check" still />{notice.text}
          </span>}
          {saved ? <>
            {!saved.isDefault && <VibeButton type="button" variant="text" disabled={!!busy || !valid}
              onClick={() => void save("default")}>{dirty ? "保存并设为新对话默认" : "设为新对话默认"}</VibeButton>}
            <VibeButton type="button" variant="text" tone="danger" disabled={!!busy} onClick={() => setConfirm("remove")}>移除服务</VibeButton>
          </> : providers.length > 0 && <VibeButton type="button" variant="text" disabled={saving}
            onClick={() => select(providers.find(service => service.isDefault))}>取消</VibeButton>}
        </div>}
    </form>
  </section>;
}
