"use client";

import { useState } from "react";
import { ASSISTANT_INBOX_CHANGED, type AssistantProfile } from "@/shared/assistant-profile";
import { VibeButton } from "../vibe/vibe-button";
import { VibeField, VibeTextAreaField, VibeSelectField } from "../vibe/vibe-field";
import { VibeNotice } from "../vibe/vibe-notice";
import { assistantRequest, requestError } from "./request";

const frequencies = [
  { value: "off", label: "不生成" },
  { value: "daily", label: "日报" },
  { value: "weekly", label: "周报" },
  { value: "both", label: "日报和周报" },
] as const;
const currencies = [
  { value: "USD", label: "美元" },
  { value: "CNY", label: "人民币" },
  { value: "HKD", label: "港币" },
] as const;
type Feedback = { tone: "success" | "error"; text: string };

async function update(profile: AssistantProfile) {
  const saved = await assistantRequest<{ profile: AssistantProfile }>("profile", "PUT", profile);
  window.dispatchEvent(new Event(ASSISTANT_INBOX_CHANGED));
  return saved.profile;
}

export function ProfileSettings({ initial }: { initial: AssistantProfile }) {
  const [form, setForm] = useState(initial);
  const [limit, setLimit] = useState(String(initial.concentration ?? ""));
  const [loss, setLoss] = useState(String(initial.loss ?? ""));
  const [feedback, setFeedback] = useState<Feedback>();
  const [busy, setBusy] = useState(false);
  const change = (patch: Partial<AssistantProfile>) => {
    setForm({ ...form, ...patch });
    setFeedback(undefined);
  };
  const valid = (value: string) =>
    !value || (/^\d{1,3}(?:\.\d{1,2})?$/.test(value) && Number(value) > 0 && Number(value) <= 100);
  async function save() {
    if (busy) return;
    if (!valid(limit) || !valid(loss)) {
      setFeedback({ tone: "error", text: "提醒线请填 0.01 到 100，最多两位小数。留空即可关闭。" });
      return;
    }
    setBusy(true);
    try {
      const next = await update({ ...form, concentration: limit ? Number(limit) : null, loss: loss ? Number(loss) : null });
      setForm(next);
      setFeedback({ tone: "success", text: "偏好与提醒已保存，新问题会使用当前偏好。" });
    } catch (error) {
      setFeedback({ tone: "error", text: requestError(error) });
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="assistant-settings assistant-profile" id="assistant-profile" aria-label="投资偏好与提醒">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="assistant-row">
          <h2>长期偏好</h2>
          <VibeButton
            type="button"
            size="compact"
            variant="text"
            disabled={busy || !form.preferences}
            onClick={() => change({ preferences: "" })}
          >
            清空偏好
          </VibeButton>
        </div>
        <VibeTextAreaField
          fieldId="assistant-preferences"
          label="希望助手记住什么"
          value={form.preferences}
          rows={3}
          disabled={busy}
          maxLength={600}
          onChange={(event) => change({ preferences: event.target.value })}
          placeholder="例如，我以长期持有为主，分析时先看集中度和亏损，再看收益。"
        />
        <h2>站内提醒</h2>
        <div className="assistant-funding-fields">
          <VibeSelectField
            fieldId="assistant-frequency"
            label="定期报告"
            options={frequencies}
            value={form.reports}
            disabled={busy}
            onValueChange={(reports) => change({ reports })}
          />
          <VibeSelectField
            fieldId="assistant-report-currency"
            label="报告计价"
            options={currencies}
            value={form.currency}
            disabled={busy}
            onValueChange={(currency) => change({ currency })}
          />
          <VibeField
            fieldId="assistant-weight"
            label="单项持仓占比（%）"
            value={limit}
            placeholder="不提醒"
            inputMode="decimal"
            disabled={busy}
            onChange={(event) => {
              setLimit(event.target.value);
              setFeedback(undefined);
            }}
          />
          <VibeField
            fieldId="assistant-loss"
            label="单日亏损（%）"
            value={loss}
            placeholder="不提醒"
            inputMode="decimal"
            disabled={busy}
            onChange={(event) => {
              setLoss(event.target.value);
              setFeedback(undefined);
            }}
          />
        </div>
        {feedback && (
          <VibeNotice role={feedback.tone === "success" ? "status" : "alert"} tone={feedback.tone}>
            {feedback.text}
          </VibeNotice>
        )}
        <div className="assistant-actions">
          <VibeButton type="submit" variant="primary" disabled={busy}>
            {busy ? "保存中…" : "保存偏好与提醒"}
          </VibeButton>
        </div>
      </form>
      <aside className="assistant-settings-help">
        <h2>跨会话记忆</h2>
        <p>保存的偏好会随新问题发给所选模型。请勿填写账号、密钥或身份信息。清空后保存可停止使用，不会改写历史会话。</p>
        <h2>检查时间</h2>
        <p>
          桌面看板打开时每 5
          分钟检查一次，也会在已有后台采集完成后检查。按上海日期生成上一天和上周一至周日的报告。关停服务期间不会检查。
        </p>
        <p>
          提醒线留空即关闭。按可核对的非现金单项持仓占总资产比例和全部账本当日亏损率分别判断，每类每日最多提醒一次。报告和提醒仅保存在本机，不自动调用模型。
        </p>
      </aside>
    </section>
  );
}

export function PreferenceProposal({
  value,
  disabled,
  finish,
}: {
  value: string;
  disabled: boolean;
  finish(saved: boolean): void;
}) {
  const [input, change] = useState(value);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>();
  async function apply() {
    if (busy || !input.trim()) return;
    setBusy(true);
    try {
      const { profile } = await assistantRequest<{ profile: AssistantProfile }>("profile");
      const preferences = Array.from(new Set([...profile.preferences.split("\n"), input.trim()].filter(Boolean))).join("\n");
      if (preferences.length > 600) throw Error("偏好合计超过 600 字，请到设置中精简已有内容。");
      if (profile.preferences !== preferences) await update({ ...profile, preferences });
      finish(true);
    } catch (error) {
      setFeedback({ tone: "error", text: requestError(error) });
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="assistant-funding">
      <VibeTextAreaField
        fieldId="assistant-remember"
        label="添加到长期偏好"
        value={input}
        maxLength={600}
        disabled={busy || disabled}
        rows={2}
        onChange={(e) => change(e.target.value)}
      />
      <span className="assistant-hint">确认后，新问题会附上这条偏好并发送给所选模型。</span>
      {feedback && (
        <VibeNotice role="alert" tone="error">
          {feedback.text}
        </VibeNotice>
      )}
      <div className="assistant-actions">
        <VibeButton type="button" variant="outline" size="compact" disabled={disabled || busy} onClick={() => finish(false)}>
          取消
        </VibeButton>
        <VibeButton
          type="button"
          variant="primary"
          size="compact"
          disabled={disabled || busy || !input.trim()}
          onClick={() => void apply()}
        >
          确认记住
        </VibeButton>
      </div>
    </div>
  );
}
