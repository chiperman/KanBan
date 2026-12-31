import type { AssistantState, QueryKind, Selection } from "@/shared/assistant";
import { VibeSelect, VibeField } from "../vibe/vibe-field";
import { VibeCheckbox } from "../vibe/vibe-choice-control";
import { VibeDateField } from "../vibe/vibe-date-field";
import { VibeButton } from "../vibe/vibe-button";
import { books, kinds, currencies, changeKind, describe, issue, suggest, type Query } from "./selection";

export function Conditions({ query, state, change, question, apply }: {
  query: Query; state: AssistantState; change(q: Query): void; question: string; apply(): void;
}) {
  const { kind, selection: s } = query;
  const selected = s.scope.kind === "accounts" ? s.scope.ids : [];
  const historical = kind === "performance" || kind === "trend";
  function patch(fields: Partial<Selection>) { change({ kind, selection: { ...s, ...fields } }); }
  const error = issue(query, state);
  return <>
    <h2>核对查询条件</h2>
    {question.trim() && <VibeButton onClick={() => change(suggest(question, query, state))}>从问题预填</VibeButton>}
    <VibeSelect fieldId="aa-kind" label="查询动作" value={kind}
      options={(Object.keys(kinds) as QueryKind[]).map(value => ({ value, label: kinds[value] }))}
      onValueChange={k => change(changeKind(query, k, state.today))} />
    <VibeSelect fieldId="aa-scope" label="查询范围" value={s.scope.kind}
      options={[{ value: "all", label: kind === "performance" ? "全部账本" : "全部账户" },
        { value: "accounts", label: "指定账户", disabled: historical },
        { value: "book", label: "指定账本", disabled: kind !== "performance" }]}
      onValueChange={value => patch({ scope: value === "accounts" ? { kind: value, ids: [] } :
        value === "book" ? { kind: value, id: "us-stocks" } : { kind: "all" } })} />
    {s.scope.kind === "book" && <VibeSelect fieldId="aa-ledger" label="账本" value={s.scope.id} options={books}
      onValueChange={id => patch({ scope: { kind: "book", id } })} />}
    {s.scope.kind === "accounts" && (state.accounts.length ? state.accounts.map(a =>
      <label key={a.id}><VibeCheckbox checked={selected.includes(a.id)} onCheckedChange={checked =>
        patch({ scope: { kind: "accounts", ids: checked ? [...selected, a.id] : selected.filter(id => id !== a.id) } })} /> {a.name}</label>) :
      <p>暂无可选账户</p>)}
    <VibeSelect fieldId="aa-currency" label="计价币种" value={s.currency} options={currencies} onValueChange={currency => patch({ currency })} />
    {historical ? <>
      <VibeDateField fieldId="aa-start" label="开始日期（上海）" max={state.today} value={s.start} onValueChange={start => patch({ start })} />
      <VibeDateField fieldId="aa-end" label="结束日期（上海）" max={state.today} value={s.end} onValueChange={end => patch({ end })} />
    </> : <small>今日快照 · {state.today}（上海）</small>}
    {s.trial && <>
      <VibeField fieldId="aa-symbol" label="持仓代码" value={s.trial.symbol}
        onChange={e => patch({ trial: { ...s.trial!, symbol: e.target.value.toUpperCase() } })} />
      <VibeField fieldId="aa-percent" label="涨跌幅（%，下跌填负数）" type="number" min="-100" step="any"
        value={Number.isFinite(s.trial.changePercent) ? String(s.trial.changePercent) : ""}
        onChange={e => patch({ trial: { ...s.trial!, changePercent: e.target.valueAsNumber } })} />
    </>}
    {error ? <p role="alert">{error}</p> : <small>{describe(query, state.accounts)}</small>}
    <VibeButton disabled={!!error} variant="primary" onClick={apply}>使用以上条件</VibeButton>
  </>;
}
