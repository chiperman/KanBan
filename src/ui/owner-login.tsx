"use client";

import { tzzbSite } from "@/shared/tzzb-preview";
import { startAuthentication } from "@simplewebauthn/browser";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";

import { VibeButton, VibeLink } from "@/ui/vibe/vibe-button";
import { VibeIcon } from "@/ui/vibe/vibe-icon";
import { VibeNotice } from "@/ui/vibe/vibe-notice";
import { VibeVerificationCode, type VibeVerificationCodeHandle } from "@/ui/vibe/vibe-verification-code";

type LoopbackChallenge = { port: number; challenge: string };

async function confirmLocalSession(proof: LoopbackChallenge) {
  if (window.location.origin !== tzzbSite(process.env.NODE_ENV)?.origin ||
      !Number.isInteger(proof.port) || proof.port < 1024 || proof.port > 65535 ||
      typeof proof.challenge !== "string" || !/^[A-Za-z0-9_-]{32}$/.test(proof.challenge)) return;
  await fetch("http://127.0.0.1:" + proof.port + "/", {
    method: "POST", body: proof.challenge, credentials: "omit", cache: "no-store",
    redirect: "error", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(3000),
  }).catch(() => undefined);
}

type LoginState = "idle" | "pending";
type LoginMode = "choice" | "recovery-totp";

interface OwnerLoginProps {
  ownerProvisioned: boolean;
  recoveryConfigured: boolean;
}

function recoveryRetryAt(response: Response): number {
  const value = response.headers.get("Retry-After");
  if (value && /^\d+$/.test(value)) {
    const seconds = Number(value);
    if (Number.isFinite(seconds)) return Date.now() + seconds * 1000;
  }
  const date = value ? Date.parse(value) : NaN;
  return Number.isFinite(date) ? date : Date.now() + 300_000;
}

function LoginVisual() {
  const stage = useRef<HTMLDivElement>(null);
  const [computer, setComputer] = useState<ReactNode>(null);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (!entry.contentRect.width) return;
      observer.disconnect();
      void import("./locked-computer/locked-computer")
        .then(({ LockedComputer }) => setComputer(<LockedComputer />))
        .catch(error => console.error("登录插图加载失败", error));
    });
    observer.observe(stage.current!);
    return () => observer.disconnect();
  }, []);

  return <div className="login-visual-stage" ref={stage}>{computer}</div>;
}

function observeLoginFeedback(feedback: HTMLDivElement | null) {
  const page = feedback?.closest<HTMLElement>(".page-locked");
  const main = feedback?.closest("main");
  const column = feedback?.closest(".login-auth-column");
  if (!feedback || !page || !main || !column) return;

  // 提示不参与登录区居中，只让超出可用空间的部分推低页脚。
  const observer = new ResizeObserver(() => {
    const overflow = feedback.getBoundingClientRect().bottom - main.getBoundingClientRect().bottom;
    page.style.setProperty("--login-overflow", `${Math.max(0, overflow)}px`);
  });
  observer.observe(main);
  observer.observe(column);
  observer.observe(feedback);
  return () => {
    observer.disconnect();
    page.style.removeProperty("--login-overflow");
  };
}

export function OwnerLogin({
  ownerProvisioned,
  recoveryConfigured,
}: OwnerLoginProps) {
  const [state, setState] = useState<LoginState>("idle");
  const [mode, setMode] = useState<LoginMode>("choice");
  const [loginError, setLoginError] = useState("");
  const [notice, setNotice] = useState("");
  const authPendingRef = useRef(false);
  const [recoveryError, setRecoveryError] = useState("");
  const [recoveryPending, setRecoveryPending] = useState(false);
  const [recoveryRetryDeadline, setRecoveryRetryDeadline] = useState<number | null>(null);
  const recoveryRateLimited = recoveryRetryDeadline !== null;
  const recoveryCodeRef = useRef<VibeVerificationCodeHandle>(null);
  // 只要存在任一登录方式即为锁定态：允许仅剩 TOTP 时仍能登录与恢复。
  const locked = ownerProvisioned || recoveryConfigured;
  const error = mode === "recovery-totp" ? recoveryError : loginError;

  useEffect(() => {
    if (recoveryRetryDeadline === null) return;
    const timer = window.setTimeout(() => {
      setRecoveryRetryDeadline(null);
      setRecoveryError("");
      if (mode === "recovery-totp") setNotice("可以重新输入 TOTP 验证码。");
    }, Math.max(0, recoveryRetryDeadline - Date.now()));
    return () => window.clearTimeout(timer);
  }, [recoveryRetryDeadline, mode]);

  function showRecoveryTotp() {
    if (authPendingRef.current) return;
    setState("idle");
    setLoginError("");
    setNotice("");
    if (!recoveryRateLimited) setRecoveryError("");
    setMode("recovery-totp");
  }

  function returnToLoginChoice() {
    if (authPendingRef.current) return;
    if (!recoveryRateLimited) setRecoveryError("");
    setNotice("");
    setMode("choice");
  }

  async function login() {
    if (authPendingRef.current) return;
    setLoginError("");
    setNotice("");
    if (typeof window.PublicKeyCredential === "undefined") {
      setLoginError(`当前浏览器或设备不支持 Passkey，请换用支持 Passkey 的浏览器${recoveryConfigured ? "或使用 TOTP 登录" : "或设备"}。`);
      return;
    }
    authPendingRef.current = true;
    setState("pending");
    let stage: "options" | "ceremony" | "verify" = "options";
    let authenticated = false;
    try {
      // options 是只读请求；挂起时让用户能拿到错误并重新发起，不卡住 pending 状态。
      const optionsResponse = await fetch("/api/auth/login/options", {
        method: "POST",
        signal: AbortSignal.timeout(15_000),
      });
      if (!optionsResponse.ok) {
        const result = await optionsResponse.json().catch(() => null);
        setLoginError(result?.error ?? "暂时无法开始 Passkey 登录，请稍后重试。");
        return;
      }
      const optionsJSON = await optionsResponse.json();
      stage = "ceremony";
      const assertion = await startAuthentication({
        optionsJSON,
      });
      stage = "verify";
      const verifyResponse = await fetch("/api/auth/login/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(assertion),
      });
      const result = await verifyResponse.json().catch(() => null);
      if (!verifyResponse.ok) {
        setLoginError(result?.error ?? "Passkey 登录验证未通过，请重试。");
        return;
      }
      if (result?.ok !== true) {
        setLoginError("尚未确认登录结果，请重试。");
        return;
      }
      authenticated = true;
      window.location.reload();
    } catch (caught) {
      if (stage === "ceremony") {
        const cause = caught instanceof Error && caught.cause instanceof Error ? caught.cause : caught;
        if (cause instanceof Error && ["AbortError", "NotAllowedError"].includes(cause.name)) {
          setNotice("Passkey 验证未完成，可能已取消或等待超时；可重新发起登录。");
        } else {
          setLoginError("设备未能完成 Passkey 验证，请重试或换用支持 Passkey 的浏览器与设备。");
        }
      } else {
        setLoginError(stage === "verify" ? "连接中断，尚未确认登录结果，请检查连接后重试。" : "无法开始 Passkey 登录，请检查连接后重试。");
      }
    } finally {
      if (!authenticated) {
        authPendingRef.current = false;
        setState("idle");
      }
    }
  }

  async function verifyRecoveryTotp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (authPendingRef.current || recoveryRateLimited) return;
    const data = new FormData(event.currentTarget);
    authPendingRef.current = true;
    setRecoveryPending(true);
    setRecoveryError("");
    setNotice("");
    let authenticated = false;
    try {
      const response = await fetch("/api/auth/recovery/totp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: data.get("code") }),
      });
      const result = await response.json().catch(() => null) as { ok?: boolean; error?: string; loopback?: LoopbackChallenge } | null;
      if (!response.ok) {
        const rateLimited = response.status === 429;
        if (rateLimited) setRecoveryRetryDeadline(recoveryRetryAt(response));
        setRecoveryError(result?.error ?? "TOTP 验证失败");
        if (!rateLimited) {
          window.requestAnimationFrame(() => recoveryCodeRef.current?.focus());
        }
        return;
      }
      if (result?.ok !== true) {
        setRecoveryError("尚未确认登录结果，请重试。");
        return;
      }
      authenticated = true;
      if (result.loopback) await confirmLocalSession(result.loopback);
      window.location.reload();
    } catch {
      setRecoveryError("TOTP 验证失败，请检查连接后重试");
      window.requestAnimationFrame(() => recoveryCodeRef.current?.focus());
    } finally {
      if (!authenticated) {
        authPendingRef.current = false;
        setRecoveryPending(false);
      }
    }
  }

  return (
    <section
      aria-labelledby="login-title"
      className="login-gate vibe-auth-surface"
      data-testid="login-gate"
      data-vibe-surface="auth-panel"
    >
      <div className="login-auth-column">
        <h1 id="login-title">资产看板</h1>
        <div className="login-flow" key={locked ? mode : "setup"}>
          {!locked ? (
            <div className="login-actions first-run-actions">
              <VibeLink className="login-enter" href="/setup" variant="primary">
                <VibeIcon name="key" />
                <span>设置 Passkey</span>
                <VibeIcon name="arrow-right" />
              </VibeLink>
            </div>
          ) : null}
          {locked && mode === "choice" ? (
            <div className="login-actions login-actions--choice">
              {ownerProvisioned ? (
                <VibeButton
                  className="login-enter"
                  type="button"
                  disabled={state === "pending"}
                  onClick={login}
                  variant="primary"
                >
                  <VibeIcon name="key" still={state === "pending"} />
                  <span>{state === "pending" ? "正在验证…" : "使用 Passkey 登录"}</span>
                  <VibeIcon name="arrow-right" still={state === "pending"} />
                </VibeButton>
              ) : null}
              {recoveryConfigured && !ownerProvisioned ? (
                <VibeButton
                  className="login-enter"
                  type="button"
                  onClick={showRecoveryTotp}
                  variant="primary"
                >
                  <VibeIcon name="key" />
                  <span>使用 TOTP 登录</span>
                  <VibeIcon name="arrow-right" />
                </VibeButton>
              ) : null}
            </div>
          ) : null}
          {mode === "recovery-totp" ? (
            <form
              className="login-form"
              data-vibe-surface="auth-flow"
              onSubmit={verifyRecoveryTotp}
            >
              <VibeVerificationCode
                aria-describedby={recoveryError ? "recovery-totp-error" : undefined}
                aria-invalid={recoveryError ? true : undefined}
                disabled={recoveryPending || recoveryRateLimited}
                fieldId="recovery-totp-code"
                label="TOTP 验证码"
                name="code"
                ref={recoveryCodeRef}
                required
              />
              <div className="login-actions">
                <VibeButton
                  type="submit"
                  disabled={recoveryPending || recoveryRateLimited}
                  variant="primary"
                >
                  {recoveryPending ? "正在验证…" : "完成 TOTP 登录"}
                </VibeButton>
                <VibeButton
                  type="button"
                  disabled={recoveryPending}
                  onClick={returnToLoginChoice}
                  variant="text"
                >
                  返回
                </VibeButton>
              </div>
            </form>
          ) : null}
        </div>
        <div className="login-alternatives">
          {locked && ownerProvisioned && recoveryConfigured && mode === "choice" ? (
            <VibeButton
              className="login-totp-entry"
              type="button"
              disabled={state === "pending"}
              onClick={showRecoveryTotp}
              variant="text"
            >
              使用 TOTP 登录
            </VibeButton>
          ) : null}
          <VibeLink href="/?mode=demo" variant="text" aria-label="进入演示模式">
            演示模式
          </VibeLink>
          <div className="login-feedback" ref={observeLoginFeedback}>
            <div role="status" aria-atomic="true">
              {state === "pending" || recoveryPending ? (
                <span className="login-pending">正在验证…</span>
              ) : null}
              {notice ? <VibeNotice tone="info">{notice}</VibeNotice> : null}
            </div>
            <div role="alert" aria-atomic="true">
              {error ? (
                <VibeNotice
                  id={mode === "recovery-totp" ? "recovery-totp-error" : undefined}
                  tone="error"
                >
                  {error}
                </VibeNotice>
              ) : null}
            </div>
          </div>
        </div>
      </div>
      <LoginVisual />
    </section>
  );
}
