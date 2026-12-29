"use client";

import {
  createTokenInputController, toLabel, TokenInput, TokenInputEditor, TokenInputToken, TokenInputTokenRemove,
  type TokenInputValue,
} from "@ui-sdk/react/token-input";
import {
  createTriggerMenuController, TriggerMenu, TriggerMenuContent, TriggerMenuEmpty, TriggerMenuGroup, TriggerMenuGroupLabel,
  TriggerMenuItem, TriggerMenuItemIcon, TriggerMenuList, TriggerMenuStatus, type TriggerDefinition,
} from "@ui-sdk/react/trigger-menu";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { displayText, MAX_QUESTION, MAX_REFERENCES, referenceKinds as kinds, type AssistantMessage, type AssetReference, type ToolShortcut } from "@/shared/assistant";
import { explicitSymbols, sameSymbol, skillInputIssue } from "@/shared/assistant-input";
import { VibeButton } from "../vibe/vibe-button";
import { VibeIcon } from "../vibe/vibe-icon";
import { VibeSegmentedControl } from "../vibe/vibe-segmented-control";
import { assistantRequest, requestError } from "./request";

type Shortcut = Omit<ToolShortcut, "order" | "starter">;

// 本机操作不注册为模型工具。
const localActions: Shortcut[] = [
  { id: "preference", group: "助手", icon: "settings", label: "长期偏好", hint: "确认后记住回答偏好", keywords: ["记忆", "memory"] },
  { id: "inbox", group: "助手", icon: "bell", label: "报告与提醒", hint: "打开站内日报、周报和提醒", keywords: ["通知", "inbox"] },
];
type Filter = "all" | AssetReference["kind"];
const filters = [
  { value: "all", label: "全部" },
  { value: "book", label: kinds.book.label },
  { value: "account", label: kinds.account.label },
  { value: "holding", label: kinds.holding.label },
] as const;

const triggers: TriggerDefinition[] = [
  ...["/", "／"].map(char => ({ char, boundary: "anywhere" as const, type: "command" })),
  ...["@", "＠"].map(char => ({ char, boundary: "anywhere" as const, type: "reference" })),
];
const at = (trigger: string | null) => trigger === "@" || trigger === "＠";
const slashQuery = /(?<![\w.:/／\\-])[/／][\p{L}\p{N}\p{M}_.-]*$/u;

function pendingQuery(value: TokenInputValue) {
  const text = value.map(part => typeof part === "string" ? part : "\uFFFC").join("");
  return /(?<![\w.+-])[@＠][\p{L}\p{N}\p{M}_.-]*/u.exec(text) ?? slashQuery.exec(text.trimEnd());
}

export function isPendingQuery(value: TokenInputValue) {
  return !!pendingQuery(value);
}

export function inheritedReferences(value: TokenInputValue, shortcuts: ToolShortcut[], basis?: AssistantMessage, excluded?: string[]) {
  const references = basis?.metadata?.references;
  if (!references?.length || value.some(part => typeof part !== "string" &&
    (part.type !== "skill" || part.value === "preference" || shortcuts.some(item => item.id === part.value && item.recordKind)))) return [];
  const text = value.filter(part => typeof part === "string").join("");
  if (/记住|记一笔|补记|作废|更正|登记|(?:全部|所有|各个)(?:账户|账本|来源|资产)|整个组合/.test(text)) return [];
  const codes = explicitSymbols(text);
  const covered = codes.every(code => references.some(ref => ref.kind === "holding" && sameSymbol(code, ref.label)));
  return references.filter(ref => !excluded?.includes(ref.key) && (ref.kind !== "holding" ||
    (covered && !/(?:全部|所有|其他|其它)持仓|总资产有多少/.test(text) && (!codes.length || codes.some(code => sameSymbol(code, ref.label))))));
}

export function draftIssue(value: TokenInputValue, shortcuts: ToolShortcut[], inheritedHoldings: number) {
  const ids = value.flatMap(part => typeof part !== "string" && part.type === "skill" ? [part.value] : []);
  if (!ids.length) return;
  const text = value.map(part => typeof part === "string" ? part : " ").join("").trim();
  if (ids.includes("preference")) {
    if (value.filter(part => typeof part !== "string").length !== 1) return "长期偏好只保存文字，请单独发送。";
    return text ? undefined : "输入希望助手记住的回答偏好。";
  }
  const selected = shortcuts.filter(skill => ids.includes(skill.id));
  if (selected.length !== ids.length) return "功能已变更或重复，请移除后用 / 重新选择。";
  return skillInputIssue(selected, text, inheritedHoldings + value.filter(part => typeof part !== "string" && part.type === "holding").length);
}

export function editableQuestion(message: AssistantMessage, shortcuts: ToolShortcut[]) {
  const value: TokenInputValue = [];
  const metadata = message.metadata;
  if (!metadata) return [displayText(message)];
  for (const part of metadata.displayParts) {
    if (typeof part === "string") value.push(part);
    else if (part.label.startsWith("/")) {
      const skill = shortcuts.find(item => item.id === part.value);
      if (!skill) return;
      value.push({ type: "skill", value: skill.id, label: part.label });
    } else {
      const ref = metadata.references.find(item => item.key === part.value);
      if (!ref) return;
      value.push({ type: ref.kind, value: ref.key, label: part.label });
    }
  }
  return value;
}

export function AssistantInput({ input, draft, shortcuts, busy, running, followUp, change, openInbox, send, children, issue }: {
  issue: ReturnType<typeof draftIssue>;
  children: ReactNode;
  input: RefObject<HTMLDivElement | null>;
  draft: TokenInputValue;
  shortcuts: ToolShortcut[];
  busy: boolean;
  running: boolean;
  followUp: boolean;
  change(value: TokenInputValue): void;
  openInbox(): void;
  send(value: TokenInputValue): void;
}) {
  const [controller] = useState(createTokenInputController);
  const [menu] = useState(createTriggerMenuController);
  const typed = useRef(draft);
  const [trigger, setTrigger] = useState<string | null>(null);
  const referencing = at(trigger);
  const [filter, setFilter] = useState<Filter>("all");
  const [references, setReferences] = useState<AssetReference[]>();
  const [error, setError] = useState("");
  const [revision, retry] = useState(0);
  const [limit, setLimit] = useState("");
  const active = new Set(draft.flatMap(part => typeof part !== "string" && part.type === "skill" ? [part.value] : []));
  const actions: Shortcut[] = [...shortcuts, ...localActions];
  const groups = Map.groupBy(actions.filter(item => !active.has(item.id)), item => item.group);
  const selected = new Set(draft.flatMap(part => typeof part === "string" || part.type === "skill" ? [] : [part.value]));
  const pending = pendingQuery(draft);
  const hint = limit || (!pending && issue);
  const full = selected.size >= MAX_REFERENCES;
  const choices = Map.groupBy((references ?? []).filter(item =>
    !full && !selected.has(item.key) && (filter === "all" || item.kind === filter)), item => item.kind);
  // 只有编辑原问题或换回草稿才把光标移到末尾。组词、粘贴和菜单插入沿用编辑器自己的选区。
  useLayoutEffect(() => {
    if (typed.current === draft) return;
    typed.current = draft;
    if (draft.length && document.activeElement === input.current) controller.focus({ at: "end" });
  }, [draft, controller, input]);
  function insertTrigger(trigger: "/" | "@") {
    if (menu.isOpen()) menu.insert("");
    if (document.activeElement !== input.current) controller.focus({ at: "end" });
    if (/[\w./:+\\-]$/.test(controller.editor.textBefore(1)?.text ?? "")) controller.insert(" ");
    void menu.open({ trigger });
  }
  function resumeQuery() {
    if (!pending) return;
    // 粘贴的名称还不是引用。用编辑器的文本偏移定位，不改写前后的问题或既有标签。
    const end = pending.index + pending[0].length;
    controller.focus();
    controller.editor.replace({ start: end, end }, "");
    menu.setOpen(true);
  }
  useEffect(() => {
    if (!referencing || full) return;
    const request = new AbortController();
    setError("");
    setReferences(undefined);
    assistantRequest<{ items: AssetReference[] }>("references", "GET", undefined, request.signal)
      .then(result => { if (!request.signal.aborted) setReferences(result.items); })
      .catch(reason => { if (!request.signal.aborted) setError(requestError(reason)); });
    return () => request.abort();
  }, [referencing, full, revision]);

  return <TokenInput value={draft} controller={controller} readOnly={busy} tokenDeletion="whole" copy="label"
    getTokenDescription={token => token.type === "skill" ? "功能" : kinds[token.type as AssetReference["kind"]]?.label ?? "引用"}
    onSubmit={(value, details) => {
      if (!(details.event instanceof KeyboardEvent && details.event.repeat)) send(value);
    }}
    onValueChange={(value, details) => {
      if (busy) return details.cancel();
      if (toLabel(value).length > MAX_QUESTION) {
        setLimit("问题最多 " + MAX_QUESTION + " 字，请缩短后再试。");
        return details.cancel();
      }
      setLimit("");
      typed.current = value;
      change(value);
    }}
    renderToken={token => <TokenInputToken className="assistant-reference" title={token.label}>
      <VibeIcon name={token.type === "skill" ? actions.find(action => action.id === token.value)?.icon ?? "plugin" :
        kinds[token.type as AssetReference["kind"]]?.icon ?? "database"} still />
      <span className="assistant-tag-label">{token.label.slice(1)}</span>
      <TokenInputTokenRemove><VibeIcon name="close" still /></TokenInputTokenRemove>
    </TokenInputToken>}>
    <TokenInputEditor ref={input} className="assistant-editor" aria-label="询问资产助手"
      onBlur={event => {
        // 浏览器可能先让编辑器失焦。单独的触发符不应成为无法发送的会话草稿。
        if (!busy && !event.relatedTarget?.closest(".assistant-shortcuts") && /^[/／@＠]$/.test(toLabel(draft)))
          change([]);
      }}
      onKeyDownCapture={event => {
        if (event.key !== "Escape" || busy || event.nativeEvent.isComposing || !menu.isOpen()) return;
        const match = menu.getMatch();
        if (match) {
          event.preventDefault();
          event.stopPropagation();
          menu.insert("");
        }
      }}
      placeholder={running ? "先写下一个问题" : followUp ? "继续追问…" : "问问持仓、收益，或记一笔…"} />
    {pending && !trigger && !limit && <div className="assistant-input-hint" role="status">
      <VibeButton type="button" variant="text" size="compact" disabled={busy}
        onMouseDown={event => event.preventDefault()} onClick={resumeQuery}>
        {at(pending[0][0]) ? "选择引用的资产" : "选择快捷功能"}
      </VibeButton>
      <span>或移除 {pending[0][0]} 后发送</span>
    </div>}
    {hint && <div className="assistant-input-hint" role="status">
      {typeof hint === "string" ? hint : <>
        <VibeButton type="button" size="compact" variant="text" disabled={busy}
          onMouseDown={event => event.preventDefault()}
          onClick={() => {
            controller.focus();
            setFilter("holding");
            void menu.open({ trigger: "@" });
          }}>
          <VibeIcon name={kinds.holding.icon} still />{hint.pick}
        </VibeButton>
        <span>{hint.hint}</span>
      </>}
    </div>}
    <div className="assistant-model">
      <div className="assistant-insert">
        <VibeButton type="button" variant="text" shape="square" size="compact" aria-label="引用资产" title="引用资产 (@)"
          disabled={busy} onMouseDown={event => event.preventDefault()} onClick={() => insertTrigger("@")}>
          <VibeIcon name="at" still />
        </VibeButton>
        <VibeButton type="button" variant="text" shape="square" size="compact" aria-label="选择功能" title="选择功能 (/)"
          disabled={busy} onMouseDown={event => event.preventDefault()} onClick={() => insertTrigger("/")}>
          <VibeIcon name="overview" still />
        </VibeButton>
      </div>
      {children}
    </div>
    <TriggerMenu controller={menu} triggers={triggers} onOpenChange={(open, details) => {
      const mention = at(details.trigger);
      if (open) {
        const before = controller.editor.textBefore(MAX_QUESTION)?.text ?? "";
        if (mention ? /[\w.+-][@＠][^@＠]*$/u.test(before) : !slashQuery.test(before)) return details.cancel();
      }
      setTrigger(open ? details.trigger : null);
      if (!open) {
        setReferences(undefined);
        setFilter("all");
      }
    }}>
      <TriggerMenuContent className="assistant-shortcuts" anchor="#assistant-composer"
        side="top" align="start" sideOffset={8} collisionPadding={12}>
        {referencing && !full && <div className="assistant-reference-filter" onMouseDown={event => event.preventDefault()}>
          <VibeSegmentedControl<Filter> label="引用类型" value={filter} onValueChange={setFilter} options={filters} />
        </div>}
        <TriggerMenuEmpty>
          {!referencing ? "没有匹配的功能，试试「持仓」或「记账」"
            : full ? "一次最多引用 " + MAX_REFERENCES + " 个对象"
            : error ? <>{error} <VibeButton type="button" size="compact" variant="text"
              onMouseDown={e => e.preventDefault()} onClick={() => retry(n => n + 1)}>重试</VibeButton></>
            : !references ? "正在读取账本、账户和持仓…"
            : "没有匹配的资产，试试账户名或持仓代码"}
        </TriggerMenuEmpty>
        <TriggerMenuList aria-label={referencing ? "引用账本、账户或持仓" : "助手快捷功能"}>
          {referencing ? Array.from(choices, ([kind, items]) => <TriggerMenuGroup key={kind}>
            {filter === "all" && <TriggerMenuGroupLabel>{kinds[kind].label}</TriggerMenuGroupLabel>}
            {items.map(item => <TriggerMenuItem key={item.key} value={item.key} label={item.label}
              keywords={[kinds[kind].label, item.hint]} onSelect={(_, details) => {
                if (busy || full) return details.preventDefault();
                details.insert({ type: kind, value: item.key, label: "@" + item.label });
              }}>
              <TriggerMenuItemIcon><VibeIcon name={kinds[kind].icon} still /></TriggerMenuItemIcon>
              <span className="assistant-choice-label">{item.label}</span>
              <span className="assistant-shortcut-hint">{item.hint}</span>
            </TriggerMenuItem>)}
          </TriggerMenuGroup>) : Array.from(groups, ([label, items]) => <TriggerMenuGroup key={label}>
            <TriggerMenuGroupLabel>{label}</TriggerMenuGroupLabel>
            {items.map(item => <TriggerMenuItem key={item.id} value={item.id} label={item.label}
              keywords={[item.hint, ...item.keywords]} onSelect={(_, details) => {
                if (!input.current || busy) return details.preventDefault();
                if (item.id === "inbox") {
                  details.insert("");
                  openInbox();
                  return;
                }
                details.insert({ type: "skill", value: item.id, label: "/" + item.label });
              }}>
              <TriggerMenuItemIcon><VibeIcon name={item.icon} still /></TriggerMenuItemIcon>
              <span>{item.label}</span>
              <span className="assistant-shortcut-hint">{item.hint}</span>
            </TriggerMenuItem>)}
          </TriggerMenuGroup>)}
        </TriggerMenuList>
        <TriggerMenuStatus className="assistant-shortcut-help">
          {state => <>
            <span>{state.count} 项{referencing ? "可引用" : "功能"}</span>
            <span>{state.count > 0 && "↑↓ 选择　↵ 使用　"}Esc 关闭</span>
          </>}
        </TriggerMenuStatus>
      </TriggerMenuContent>
    </TriggerMenu>
  </TokenInput>;
}
