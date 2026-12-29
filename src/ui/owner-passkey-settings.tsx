"use client";

import { startRegistration } from "@simplewebauthn/browser";
import { useEffect, useRef, useState } from "react";

import { shanghaiDay } from "@/domain/daily-asset-snapshots";
import { RecoverySetup } from "@/ui/recovery-setup";
import {
  requestPasskeyBinding,
  requestPasskeyOptions,
  requestPasskeyRemoval,
  requestPasskeyStatus,
} from "@/ui/security-settings-requests";
import { VibeButton } from "@/ui/vibe/vibe-button";
import { VibeDialog } from "@/ui/vibe/vibe-dialog";
import { VibeNotice } from "@/ui/vibe/vibe-notice";

type Pending = "idle" | "registering" | "removing" | "checking";

interface OwnerPasskeySettingsProps {
  configured: boolean;
  boundAt: string | null;
  recoveryConfigured: boolean;
}

/** 设置页的 Passkey 状态与操作：已登录时可重新绑定或移除，不做多凭证列表。 */
export function OwnerPasskeySettings({
  configured,
  boundAt,
  recoveryConfigured,
}: OwnerPasskeySettingsProps) {
  const [pending, setPending] = useState<Pending>("idle");
  const [configuredNow, setConfiguredNow] = useState(configured);
  const [boundAtNow, setBoundAtNow] = useState(boundAt);
  const [recoveryConfiguredNow, setRecoveryConfiguredNow] = useState(recoveryConfigured);
  const pendingRef = useRef(false);
  const [needsCheck, setNeedsCheck] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [noticeTone, setNoticeTone] = useState<"success" | "info">("success");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const busy = pending !== "idle";
  const needsRecovery = configuredNow && !recoveryConfiguredNow;

  useEffect(() => { setConfiguredNow(configured); }, [configured]);
  useEffect(() => { setBoundAtNow(boundAt); }, [boundAt]);
  useEffect(() => { setRecoveryConfiguredNow(recoveryConfigured); }, [recoveryConfigured]);

  async function register() {
    if (pendingRef.current || needsCheck) return;
    setError("");
    setNotice("");
    setNoticeTone("success");
    if (typeof window.PublicKeyCredential === "undefined") {
      setError(
        "当前浏览器或设备不支持 Passkey，请改用支持 WebAuthn 的浏览器或设备。",
      );
      return;
    }
    pendingRef.current = true;
    setPending("registering");
    let stage: "options" | "ceremony" | "verify" = "options";
    try {
      const optionsJSON = await requestPasskeyOptions();
      stage = "ceremony";
      const attestation = await startRegistration({
        optionsJSON,
      });
      stage = "verify";
      const result = await requestPasskeyBinding(attestation);
      if (result.outcome !== "confirmed") {
        setNeedsCheck(result.outcome === "unconfirmed");
        setError(result.message);
        return;
      }
      setConfiguredNow(true);
      setBoundAtNow(new Date().toISOString());
      setNotice(configuredNow ? "Passkey 已重新绑定。" : "Passkey 已绑定。");
    } catch (caught) {
      if (stage === "verify") {
        setNeedsCheck(true);
        setError("连接中断，尚未确认 Passkey 绑定结果，请先重新读取状态。");
      } else if (stage === "ceremony") {
        const cause = caught instanceof Error && caught.cause instanceof Error ? caught.cause : caught;
        if (cause instanceof Error && ["AbortError", "NotAllowedError"].includes(cause.name)) {
          setNoticeTone("info");
          setNotice("Passkey 绑定未完成，可能已取消或等待超时；现有登录方式未改变。");
        } else {
          setError("设备未能创建 Passkey，请重试或改用支持 Passkey 的浏览器与设备。");
        }
      } else {
        setError(caught instanceof Error ? caught.message : "无法开始 Passkey 绑定，请检查连接后重试。");
      }
    } finally {
      pendingRef.current = false;
      setPending("idle");
    }
  }

  async function remove() {
    if (pendingRef.current || needsCheck) return;
    pendingRef.current = true;
    setError("");
    setNotice("");
    setNoticeTone("success");
    setPending("removing");
    try {
      const result = await requestPasskeyRemoval();
      if (result.outcome !== "confirmed") {
        setNeedsCheck(result.outcome === "unconfirmed");
        setError(result.message);
        return;
      }
      setConfiguredNow(false);
      setBoundAtNow(null);
      setNotice("Passkey 已移除，请使用 TOTP 登录。");
      setConfirmRemove(false);
    } catch {
      setNeedsCheck(true);
      setError("连接中断，尚未确认移除结果，请先重新读取 Passkey 状态。");
    } finally {
      pendingRef.current = false;
      setPending("idle");
    }
  }

  async function checkStatus() {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending("checking");
    try {
      const result = await requestPasskeyStatus();
      setError("");
      setConfiguredNow(result.configured);
      setBoundAtNow(result.boundAt);
      setRecoveryConfiguredNow(result.recoveryConfigured);
      setNeedsCheck(false);
      setConfirmRemove(false);
      setNoticeTone("info");
      setNotice("已读取当前 Passkey 状态，请核对后再操作。");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "无法读取 Passkey 状态，请检查连接后重试。");
    } finally {
      pendingRef.current = false;
      setPending("idle");
    }
  }

  return (
    <section aria-label="登录保护">
      <div className="settings-row security-method">
        <div>
          <h2>Passkey</h2>
          <p>
            {needsCheck ? "绑定状态待核对" : configuredNow ? "已绑定" : "未绑定"}
            {!needsCheck && configuredNow && boundAtNow && <>
              {" · "}<time dateTime={boundAtNow}>{shanghaiDay(boundAtNow)}</time>
            </>}
          </p>
        </div>
        <div className="security-method__actions">
          {configuredNow && <VibeButton
            type="button" size="compact" variant="text" tone="danger"
            aria-label="移除 Passkey"
            aria-describedby={needsRecovery ? "passkey-removal-note" : undefined}
            disabled={busy || needsCheck || needsRecovery}
            onClick={() => { setError(""); setNotice(""); setConfirmRemove(true); }}
          >移除</VibeButton>}
          <VibeButton
            type="button" variant="outline" size="compact"
            aria-label={pending === "registering" ? "等待 Passkey…" : configuredNow ? "重新绑定 Passkey" : "绑定 Passkey"}
            disabled={busy || needsCheck}
            onClick={() => void register()}
          >
            {pending === "registering" ? "等待 Passkey…" : configuredNow ? "重新绑定" : "绑定"}
          </VibeButton>
        </div>
        {needsRecovery && <p id="passkey-removal-note">移除 Passkey 前需先配置 TOTP 登录。</p>}
        <div role="status">
          {notice && <VibeNotice className="vibe-notice--compact" tone={noticeTone}>{notice}</VibeNotice>}
        </div>
        {error && !confirmRemove && <VibeNotice role="alert" tone="error"
          actions={needsCheck && <VibeButton type="button" disabled={busy} size="compact"
            onClick={() => void checkStatus()} variant="outline">
            {pending === "checking" ? "正在读取…" : "重新读取 Passkey 状态"}
          </VibeButton>}
        >{error}</VibeNotice>}
      </div>
      <RecoverySetup configured={recoveryConfiguredNow} onConfigured={() => setRecoveryConfiguredNow(true)} />
      {confirmRemove ? (
        <VibeDialog
          actions={
            <>
              <VibeButton
                type="button"
                disabled={busy}
                onClick={() => setConfirmRemove(false)}
                variant="text"
              >
                取消
              </VibeButton>
              <VibeButton
                type="button"
                disabled={busy}
                onClick={() => void (needsCheck ? checkStatus() : remove())}
                tone="danger"
                variant="primary"
              >
                {pending === "removing" ? "正在移除…" : pending === "checking" ? "正在读取…" : needsCheck ? "重新读取状态" : error ? "重试移除" : "确认移除"}
              </VibeButton>
            </>
          }
          description={<>移除后只能用 TOTP 登录；可在登录后于设置页重新绑定。</>}
          onClose={() => setConfirmRemove(false)}
          pending={busy}
          title="移除 Passkey"
          titleId="passkey-remove-title"
        >
          {error ? <VibeNotice role="alert" tone="error">{error}</VibeNotice> : null}
        </VibeDialog>
      ) : null}
    </section>
  );
}
