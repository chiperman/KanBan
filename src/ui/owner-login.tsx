"use client";

import { startAuthentication } from "@simplewebauthn/browser";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";

import { LockedComputer } from "@/ui/locked-computer/locked-computer";
import { VibeButton, VibeLink } from "@/ui/vibe/vibe-button";
import { VibeDotIcon } from "@/ui/vibe/vibe-dot-icon";
import { VibeIcon } from "@/ui/vibe/vibe-icon";
import { VibeNotice } from "@/ui/vibe/vibe-notice";
import { VibeVerificationCode, type VibeVerificationCodeHandle } from "@/ui/vibe/vibe-verification-code";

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

const LOCKED_FLOW_SOURCES = [
  { label: "Longbridge", y: 72, route: "M148 88H160C184 88 184 212 212 212" },
  { label: "Binance", y: 134, route: "M148 150H170C190 150 190 212 212 212" },
  { label: "OKX", y: 196, route: "M148 212H212" },
  { label: "Bitget", y: 258, route: "M148 274H170C190 274 190 212 212 212" },
  { label: "Web3", y: 320, route: "M148 336H160C184 336 184 212 212 212" },
];

const LOCKED_FLOW_ROUTES = [
  ...LOCKED_FLOW_SOURCES.map(({ route }) => route),
  "M276 212H328",
  "M392 212H436",
];

function LockedProductFlow() {
  return (
    <LockedComputer>
      <g className="locked-flow-screen">
        {LOCKED_FLOW_SOURCES.map(({ label, y }, index) => (
          <g className={`locked-flow-source locked-flow-source--${index + 1}`} key={label}>
            <rect height="32" rx="3" width="96" x="52" y={y} />
            <text dominantBaseline="middle" textAnchor="middle" x="100" y={y + 16}>
              {label}
            </text>
          </g>
        ))}
        {LOCKED_FLOW_ROUTES.map((route) => (
          <g className="locked-flow-route locked-flow-route--signal" key={route}>
            <path className="locked-flow-route-base" d={route} />
          </g>
        ))}

        <g className="locked-flow-stage locked-flow-stage--sync">
          <rect height="76" rx="4" width="64" x="212" y="174" />
          <text dominantBaseline="middle" textAnchor="middle" x="244" y="212">
            SYNC
          </text>
        </g>

        <g className="locked-flow-stage locked-flow-stage--value">
          <rect height="76" rx="4" width="64" x="328" y="174" />
          <text dominantBaseline="middle" textAnchor="middle" x="360" y="212">
            VALUE
          </text>
        </g>

        <g className="locked-flow-stage locked-flow-stage--dashboard">
          <text className="locked-flow-dashboard-label" x="436" y="142">
            READ ONLY
          </text>
          <rect height="134" rx="4" width="184" x="436" y="154" />
          <circle cx="458" cy="182" r="10" />
          <path d="M476 176H526M476 186H518" />
          <path d="M448 212H608" />
          <path d="M448 226H520M448 238H510" />
          <rect height="5" width="8" x="450" y="252" />
          <rect height="5" width="8" x="468" y="252" />
          <rect height="5" width="8" x="486" y="252" />
          <rect height="5" width="8" x="450" y="266" />
          <rect height="5" width="8" x="468" y="266" />
          <rect height="5" width="8" x="486" y="266" />
          <circle cx="550" cy="232" r="3" />
          <circle cx="568" cy="232" r="3" />
          <circle cx="586" cy="232" r="3" />
          <circle
            className="locked-flow-dashboard-point-base"
            cx="606"
            cy="232"
            r="3"
          />
          <circle className="locked-flow-dashboard-point" cx="606" cy="232" r="3" />
          <rect height="12" width="12" x="544" y="252" />
          <rect height="12" width="12" x="568" y="252" />
          <rect height="12" width="12" x="592" y="252" />
          <path className="locked-flow-dashboard-chart" d="M546 196L560 182L574 192L594 170" />
          <circle
            className="locked-flow-dashboard-point-base"
            cx="594"
            cy="170"
            r="3"
          />
          <circle className="locked-flow-dashboard-point" cx="594" cy="170" r="3" />
        </g>
      </g>
    </LockedComputer>
  );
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
      const result = await response.json().catch(() => null) as { ok?: boolean; error?: string } | null;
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
          <div role="status" className={notice ? "login-error" : undefined}>
            {notice ? <VibeNotice tone="info">{notice}</VibeNotice> : null}
          </div>
          {loginError ? (
            <VibeNotice className="login-error" role="alert" tone="error">
              {loginError}
            </VibeNotice>
          ) : null}
          {!locked ? (
            <div className="login-actions first-run-actions">
              <VibeLink className="login-enter" href="/setup" variant="primary">
                <VibeDotIcon name="key" />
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
                  <VibeDotIcon name="key" />
                  <span>{state === "pending" ? "正在验证…" : "使用 Passkey 登录"}</span>
                  <VibeIcon name="arrow-right" />
                </VibeButton>
              ) : null}
              {recoveryConfigured && !ownerProvisioned ? (
                <VibeButton
                  className="login-enter"
                  type="button"
                  onClick={showRecoveryTotp}
                  variant="primary"
                >
                  <VibeDotIcon name="key" />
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
              {recoveryError ? (
                <VibeNotice
                  className="login-error"
                  id="recovery-totp-error"
                  role="alert"
                  tone="error"
                >
                  {recoveryError}
                </VibeNotice>
              ) : null}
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
        </div>
      </div>
      <div className="login-visual-stage">
        <LockedProductFlow />
      </div>
    </section>
  );
}
