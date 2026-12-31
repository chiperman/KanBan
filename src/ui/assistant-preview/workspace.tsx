"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { OWNER_LOCK_EVENT } from "@/shared/session-policy";
import { ThemeSwitcher } from "../theme-switcher";
import { VibeButton } from "../vibe/vibe-button";
import { VibeIcon, type VibeIconName } from "../vibe/vibe-icon";
import { useWorkbenchDisplayPreferences } from "../workbench-display-preferences";
import { Analysis } from "./analysis";
import { Conversation, History, newThread, title, type Thread } from "./conversation";
import { Overview } from "./overview";
import { simulate } from "./sample";

function Action({ icon, label, onClick }: { icon: VibeIconName; label: string; onClick(): void }) {
  return <VibeButton variant="text" size="compact" shape="square" aria-label={label} title={label} onClick={onClick}>
    <VibeIcon name={icon} />
  </VibeButton>;
}

export function AssistantPreview() {
  const [state, setState] = useState<"sample" | "locked" | "empty">("sample");
  useEffect(() => {
    const lock = () => flushSync(() => setState("locked"));
    window.addEventListener(OWNER_LOCK_EVENT, lock);
    window.addEventListener("pagehide", lock);
    return () => {
      window.removeEventListener(OWNER_LOCK_EVENT, lock);
      window.removeEventListener("pagehide", lock);
    };
  }, []);
  if (state === "locked") return <main className="ap-empty">
    <h1>预览已锁定</h1>
    <p>已清空本页会话和草稿。</p>
    <VibeButton onClick={() => setState("empty")}>重新开始模拟预览</VibeButton>
  </main>;
  return <Workspace sample={state === "sample"} lock={() => setState("locked")} />;
}

function Workspace({ sample, lock }: { sample: boolean; lock(): void }) {
  const { showSensitiveInfo: visible, toggleSensitiveInfo } = useWorkbenchDisplayPreferences();
  const [threads, setThreads] = useState(() => [newThread(1, sample)]);
  const [current, setCurrent] = useState(1);
  const [mode, setMode] = useState<"closed" | "float" | "expanded">("float");
  const [history, setHistory] = useState(false);
  const [mobileChart, setMobileChart] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const thread = threads.find(t => t.id === current)!;
  const trial = simulate(thread);
  const expanded = mode === "expanded";
  const split = expanded && thread.sample;

  function change(patch: Partial<Omit<Thread, "id">>) {
    setThreads(items => items.map(t => t.id === current ? { ...t, ...patch } : t));
  }
  const moveFocus = useRef(false);
  useLayoutEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    (mode === "closed" ? launcher : panel).current?.focus({ preventScroll: true });
  }, [current, history, mode]);
  function focusPanel() {
    setHistory(false);
    moveFocus.current = true;
  }
  function select(t: Thread) {
    setCurrent(t.id);
    setMobileChart(false);
    focusPanel();
  }
  function create() {
    const next = newThread(threads[0].id + 1);
    setThreads([next, ...threads.filter(t => t.sample || t.draft?.trim())]);
    select(next);
  }
  function close() {
    setMode("closed");
    setHistory(false);
    setMobileChart(false);
    moveFocus.current = true;
  }
  function toggleMode() {
    setMode(expanded ? "float" : "expanded");
    setMobileChart(false);
    focusPanel();
  }

  return <div className="ap-preview" data-mode={mode}>
    <header className="ap-top">
      <h1>资产看板</h1>
      <b>模拟数据</b>
      <div className="ap-tools">
        <Action icon={visible ? "eye" : "eye-off"} label={visible ? "隐藏关键信息" : "显示关键信息"}
          onClick={() => { setHistory(false); toggleSensitiveInfo(); }} />
        <ThemeSwitcher persist={false} />
        <Action icon="lock" label="锁定并清空预览" onClick={lock} />
      </div>
    </header>
    {!visible ? <main className="ap-empty" role="status">
      <VibeIcon name="eye-off" still />
      <h2>关键信息已隐藏</h2>
      <p>会话、试算和草稿已遮罩。</p>
    </main> : <>
      {!expanded && <Overview />}
      {mode === "closed" ? <VibeButton ref={launcher} className="ap-launch" variant="primary"
        onClick={() => { setMode("float"); focusPanel(); }}><VibeIcon name="assistant" />资产助手</VibeButton> :
        <section className="ap-panel" aria-label="资产助手模拟预览" ref={panel} tabIndex={-1}
          data-split={split} data-chart={mobileChart}
          onKeyDown={event => {
            if (event.key !== "Escape" || event.nativeEvent.isComposing || event.defaultPrevented ||
              event.currentTarget.querySelector('[aria-expanded="true"][aria-haspopup]')) return;
            if (history) focusPanel();
            else if (expanded) toggleMode();
            else close();
          }}>
          <section inert={history} className="ap-chat" aria-label="资产助手">
            <header className="ap-chat-head">
              <h2>{expanded ? title(thread) : <><VibeIcon name="assistant" still />资产助手</>}</h2>
              {!expanded && <small>模拟数据</small>}
              <div className="ap-tools">
                <Action icon="clock" label="历史会话" onClick={() => setHistory(true)} />
                <Action icon="plus" label="新对话" onClick={create} />
                {expanded ? <VibeButton size="compact" variant="text" onClick={toggleMode}>收回浮窗</VibeButton> :
                  <Action icon="fullscreen" label="展开分析" onClick={toggleMode} />}
                {!expanded && <Action icon="minus" label="收起助手" onClick={close} />}
              </div>
            </header>
            {split && <div className="ap-mobile">
              <VibeButton variant="text" size="compact" onClick={() => setMobileChart(!mobileChart)}>
                <VibeIcon name={mobileChart ? "assistant" : "sliders"} />{mobileChart ? "返回对话" : "查看试算图表"}
              </VibeButton>
            </div>}
            <div className="ap-conversation" key={thread.id}>
              <Conversation thread={thread} trial={trial} change={change} />
            </div>
            {split && <Analysis trial={trial} change={change} chart={thread.chart} setChart={chart => change({ chart })} />}
          </section>
          {history && <>
            <div className="ap-scrim" aria-hidden="true" onClick={focusPanel} />
            <History threads={threads} current={thread} select={select} create={create} close={focusPanel} />
          </>}
        </section>}
    </>}
  </div>;
}
