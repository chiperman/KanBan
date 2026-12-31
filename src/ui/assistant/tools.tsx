import { useState } from "react";
import type { AssistantState, Funding, Model, Proposal, Reports } from "@/shared/assistant";
import { VibeButton } from "../vibe/vibe-button";
import { VibeCheckbox } from "../vibe/vibe-choice-control";
import { VibeField, VibeSelect } from "../vibe/vibe-field";
import { VibeDateField } from "../vibe/vibe-date-field";
import { formatShanghaiDateTime } from "../shanghai-date-time";
import { books, currencies } from "./selection";
import type { Request } from "./client";

export type ToolProps = {
  state: AssistantState;
  request: Request;
  update(next: AssistantState): void;
  run(task: () => Promise<void>): void;
  busy: boolean;
};

export function Models({ state, request, update, run, busy }: ToolProps) {
  const [editing, edit] = useState<Model | null>(null);
  const [remove, setRemove] = useState(false);
  const [clear, setClear] = useState(false);
  const [saved, setSaved] = useState("");
  function select(model: Model | null) {
    setClear(false);
    setRemove(false);
    setSaved("");
    edit(model);
  }
  return <>
    <h2>模型设置</h2>
    <VibeSelect fieldId="assistant-provider" label="配置" value={editing?.id ?? "new"}
      options={[{ label: "新增模型", value: "new" }, ...state.models.map(m => ({ label: m.name, value: m.id }))]}
      onValueChange={id => select(state.models.find(m => m.id === id) ?? null)} />
    <form key={editing?.id ?? "new"} className="aa-stack" onSubmit={event => {
      event.preventDefault();
      const fields = new FormData(event.currentTarget);
      const value = (key: string) => String(fields.get(key) ?? "").trim();
      const key = value("apiKey");
      run(async () => {
        const next = await request({ action: "configure", model: {
          ...(editing && { id: editing.id }), name: value("name"), baseURL: value("url"),
          model: value("model"), temperature: Number(value("temperature")),
          ...(clear ? { apiKey: null } : key ? { apiKey: key } : {}),
        } });
        update(next);
        select(next.models.find(m => m.name === value("name") && m.model === value("model")) ?? null);
        setSaved("已保存，请在对话中核对所选模型。");
      });
    }}>
      <VibeField fieldId="assistant-name" name="name" required label="显示名称" defaultValue={editing?.name} />
      <VibeField fieldId="assistant-base" name="url" required label="兼容接口地址" type="url" defaultValue={editing?.baseURL} />
      <VibeField fieldId="assistant-model" name="model" required label="模型标识" defaultValue={editing?.model} />
      <VibeField fieldId="assistant-temperature" name="temperature" required type="number" step="any" min="0" max="2"
        label="温度" defaultValue={String(editing?.temperature ?? 0.3)} />
      <VibeField fieldId="assistant-key" name="apiKey" label={editing?.hasKey ? "API 密钥（留空保留）" : "API 密钥"}
        type="password" autoComplete="new-password" disabled={clear} />
      {editing?.hasKey && <label><VibeCheckbox checked={clear} onCheckedChange={v => setClear(v === true)} /> 保存时清空密钥</label>}
      <VibeButton disabled={busy} variant="primary" type="submit">保存模型</VibeButton>
    </form>
    {editing && <VibeButton disabled={busy} tone="danger" onClick={() => {
      if (!remove) return setRemove(true);
      run(async () => {
        update(await request({ action: "removeModel", id: editing.id }));
        select(null);
        setSaved("模型已移除");
      });
    }}>{remove ? "确认移除模型" : "移除模型"}</VibeButton>}
    {saved && <p role="status">{saved}</p>}
  </>;
}

export function Briefs({ state, request, update, run, busy }: ToolProps) {
  const [settings, change] = useState<Reports>(state.reports);
  const [saved, save] = useState(false);
  return <>
    <h2>资产简报</h2>
    <VibeSelect<Reports["frequency"]> fieldId="assistant-frequency" label="接收频率" value={settings.frequency}
      options={[{ value: "off", label: "关闭" }, { value: "daily", label: "日报" },
        { value: "weekly", label: "周报" }, { value: "both", label: "日报和周报" }]}
      onValueChange={frequency => { change({ ...settings, frequency }); save(false); }} />
    <VibeSelect fieldId="assistant-report-unit" label="简报币种" value={settings.currency} options={currencies}
      onValueChange={currency => { change({ ...settings, currency }); save(false); }} />
    <VibeButton disabled={busy} onClick={() => run(async () => {
      update(await request({ action: "reports", reports: settings }));
      save(true);
    })}>保存简报设置</VibeButton>
    {saved && <p role="status">简报设置已保存</p>}
    {!state.bulletins.length && <p>暂无简报</p>}
    {state.bulletins.map(b => <article key={b.id}>
      <h2>{b.title}</h2>
      <small>{formatShanghaiDateTime(b.at)} · 版本 {b.revision}</small>
      <p className="aa-text">{b.detail}</p>
    </article>)}
  </>;
}

export type Entry = { funding: Funding; proposal?: Proposal; receipt?: string };
export function Journal({ state, request, run, busy, entry, change, recorded }: ToolProps & {
  entry: Entry; change(next: Entry): void; recorded(): void;
}) {
  const { funding, proposal, receipt } = entry;
  function edit(patch: Partial<Funding>) { change({ funding: { ...funding, ...patch } }); }
  const directions = [{ value: "deposit", label: "入金" }, { value: "withdrawal", label: "出金" }] as const;
  if (proposal) return <>
    <h2>{receipt ? "已记账" : "确认记账"}</h2>
    <p>{books.find(b => b.value === proposal.book)?.label} · {proposal.day}（上海）</p>
    <strong>{proposal.kind === "deposit" ? "入金" : "出金"}　{proposal.amount} {proposal.currency}</strong>
    {receipt ? <VibeButton onClick={() => edit({ amount: "" })}>再记一笔</VibeButton> : <>
      <p>确认后写入以上账本。若结果未返回，请先核对账本，重试使用同一笔提案。</p>
      <VibeButton variant="primary" disabled={busy} onClick={() => run(async () => {
        const result = await request({ action: "confirm", id: proposal.id });
        change({ funding, proposal, receipt: result.id });
        recorded();
      })}>确认写入账本</VibeButton>
      <VibeButton disabled={busy} onClick={() => edit({})}>取消并修改</VibeButton>
    </>}
  </>;
  return <>
    <h2>记一笔</h2>
    <VibeSelect fieldId="assistant-book" label="投资账本" value={funding.book} options={books}
      onValueChange={book => edit({ book, currency: book === "a-shares" ? "CNY" : "USD" })} />
    <VibeSelect fieldId="assistant-direction" label="资金方向" value={funding.kind} options={directions}
      onValueChange={kind => edit({ kind })} />
    <VibeDateField fieldId="assistant-day" label="日期（上海）" max={state.today} value={funding.day} onValueChange={day => edit({ day })} />
    <VibeField fieldId="assistant-amount" label="金额" inputMode="decimal" value={funding.amount}
      onChange={e => edit({ amount: e.target.value })} />
    <VibeSelect fieldId="assistant-unit" label="原币" value={funding.currency}
      options={currencies.filter(c => c.value !== "HKD").map(({value}) => ({ value: value as Funding["currency"], label: value }))}
      onValueChange={currency => edit({ currency })} />
    <VibeButton disabled={busy || !funding.day || !/^\d+(\.\d+)?$/.test(funding.amount) || Number(funding.amount) <= 0}
      onClick={() => run(async () => {
        const proposal = await request({ action: "propose", funding });
        change({ funding, proposal });
      })}>生成提案，暂不记账</VibeButton>
  </>;
}
