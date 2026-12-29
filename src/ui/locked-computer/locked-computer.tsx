"use client";

import { Toggle } from "@ui-sdk/react/toggle";

import { useEffect, useId, useRef, useState, type PointerEvent } from "react";

import { VibeTooltip } from "../vibe/vibe-tooltip";
import {
  ART, CABLE, CABLE_WIDTH, FRONT, GLASS, KEYS, KEYBOARD_TOP, MONITOR_SIDE, MONITOR_TOP,
  POWER_FACE, POWER_POINT, SCREEN_CONTENT, SCREEN_OUTLINE, SCREEN_RECESS, SYSTEM_FRONT,
} from "./geometry";
import type { SolidPaths } from "./iso-kit";
import { playKeyboardSound, playPowerSound } from "./sounds";

function Solid({ paths, dark = false }: { paths: SolidPaths; dark?: boolean }) {
  return (
    <g className={`locked-computer-solid${dark ? " locked-computer-solid--dark" : ""}`}>
      <path className="locked-computer-fill" d={paths.fill} />
      {paths.shades.map((d, shade) => d ? (
        <path className="locked-computer-shade" data-shade={shade} d={d} key={shade} />
      ) : null)}
      <path className="locked-computer-top" d={paths.top} />
      <path className="iso-line iso-crease locked-computer-edge" d={paths.crease} />
      <path className="iso-line iso-bevel locked-computer-bevel" d={paths.bevel} />
      <path className="iso-line iso-edge locked-computer-edge" d={paths.outline} />
    </g>
  );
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
  );
}

export function LockedComputer() {
  const [powered, setPowered] = useState(true);
  const pressedKey = useRef<SVGGElement | null>(null);
  const keyPressedAt = useRef(0);
  const keyReleaseTimers = useRef(new Map<SVGGElement, ReturnType<typeof setTimeout>>());
  const id = useId();
  const screenId = `${id}-screen`;
  const scanlineId = `${id}-scanlines`;

  useEffect(() => {
    const timers = keyReleaseTimers.current;
    return () => {
      timers.forEach(clearTimeout);
      timers.clear();
    };
  }, []);

  function releaseKey() {
    const key = pressedKey.current;
    if (!key) return;
    pressedKey.current = null;
    // A quick tap must survive a paint and finish its downstroke before returning.
    const remaining = Math.max(0, 150 - (performance.now() - keyPressedAt.current));
    if (remaining === 0) {
      key.removeAttribute("data-pressed");
      return;
    }
    keyReleaseTimers.current.set(key, setTimeout(() => {
      key.removeAttribute("data-pressed");
      keyReleaseTimers.current.delete(key);
    }, remaining));
  }

  function pressKey(event: PointerEvent<SVGSVGElement>) {
    if (event.button !== 0) return;
    const key = (event.target as Element).closest<SVGGElement>("[data-computer-key]");
    if (!key) return;
    releaseKey();
    clearTimeout(keyReleaseTimers.current.get(key));
    keyReleaseTimers.current.delete(key);
    pressedKey.current = key;
    keyPressedAt.current = performance.now();
    key.setAttribute("data-pressed", "true");
    playKeyboardSound();
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function togglePower() {
    const nextPowered = !powered;
    setPowered(nextPowered);
    playPowerSound(nextPowered);
  }

  return (
    <div className="login-product-visual" data-powered={powered}>
      <svg
        aria-label={`个人资产看板电脑，${powered ? "已开机" : "已关机"}`}
        aria-describedby={`${id}-description`}
        className="locked-product-flow locked-computer"
        data-testid="locked-product-flow"
        focusable="false"
        onLostPointerCapture={releaseKey}
        onPointerCancel={releaseKey}
        onPointerDown={pressKey}
        onPointerUp={releaseKey}
        role="img"
        viewBox="0 0 680 600"
      >
        <desc id={`${id}-description`}>
          屏幕展示 Longbridge、Binance、OKX、Bitget 和 Web3 只读资产汇总动画。
          电源可开关，键盘仅有按压反馈。
        </desc>
        <defs>
          <clipPath id={screenId}><path d={SCREEN_OUTLINE} /></clipPath>
          <pattern id={scanlineId} patternUnits="userSpaceOnUse" width="1" height="1.6">
            <rect className="locked-computer-scanline" width="1" height="0.45" />
          </pattern>
        </defs>
        <ellipse className="locked-computer-shadow" cx="326" cy="530" rx="250" ry="24" />
        {ART.chassisFeet.map((paths, index) => <Solid paths={paths} dark key={`foot-${index}`} />)}
        <Solid paths={ART.chassis} />
        <g className="locked-computer-panel" transform={SYSTEM_FRONT}>
          <rect className="locked-computer-recess" x="-65" y="-23" width="72" height="12" rx="1" />
          <rect className="locked-computer-drive" x="-61" y="-19" width="52" height="2.5" rx="0.5" />
          <rect className="locked-computer-drive" x="-6" y="-20" width="8" height="5" rx="0.6" />
          {Array.from({ length: 12 }, (_, i) => (
            <rect className="locked-computer-slot" x={48 + i * 4} y="-22" width="1.5" height="10" rx="0.7" key={i} />
          ))}
          <circle className="locked-computer-led" cx="97" cy="-16.5" r="1.2" />
        </g>
        <g className="locked-computer-panel" transform={POWER_FACE}>
          <circle className="locked-computer-recess" r="6.4" />
          <circle className="locked-computer-power-rim" r="5.8" />
          <g className="locked-computer-switch">
            <circle className="locked-computer-cap" cy="0.35" r="4.8" />
            <path className="iso-line locked-computer-power-mark" d="M0-2.5V0M-1.7-1.8A2.5 2.5 0 1 0 1.7-1.8" data-free="" />
          </g>
        </g>
        <Solid paths={ART.monitorFoot} />
        <Solid paths={ART.monitorNeck} dark />
        <Solid paths={ART.monitor} />
        <g className="locked-computer-panel" transform={MONITOR_TOP}>
          {Array.from({ length: 13 }, (_, i) => (
            <rect className="locked-computer-slot" x="-66" y={-61 + i * 3.5} width="132" height="1.4" rx="0.7" key={i} />
          ))}
        </g>
        <g className="locked-computer-panel" transform={MONITOR_SIDE}>
          <rect className="locked-computer-panel-seam" x="-24" y="-190" width="92" height="142" rx="4" />
          {Array.from({ length: 14 }, (_, i) => (
            <rect className="locked-computer-slot" x={-16 + i * 4} y="-180" width="1.5" height="38" rx="0.7" key={i} />
          ))}
          {[-19, 63].flatMap((x) => [-185, -53].map((y) => (
            <circle className="locked-computer-screw" cx={x} cy={y} r="0.9" key={`${x}-${y}`} />
          )))}
        </g>
        <g className="locked-computer-panel" transform={FRONT}>
          <rect className="locked-computer-panel-seam" x="-113" y="-192" width="226" height="146" rx="5" />
          <rect className="locked-computer-bezel" x="-109" y="-187" width="218" height="130" rx="9" />
          {[-110, 110].flatMap((x) => [-189, -49].map((y) => (
            <circle className="locked-computer-screw" cx={x} cy={y} r="0.8" key={`${x}-${y}`} />
          )))}
          {[75, 86, 97].map((x) => <rect className="locked-computer-recess" x={x} y="-52" width="6" height="3" rx="0.6" key={x} />)}
        </g>
        {SCREEN_RECESS.map((d, index) => <path className="locked-computer-crt-wall" data-wall={index < 16 ? "upper" : "lower"} d={d} key={index} />)}
        <g transform={GLASS}>
          <path className="locked-computer-glass" d={SCREEN_OUTLINE} />
          <g clipPath={`url(#${screenId})`}>
            <g className="locked-computer-picture">
              <g transform={SCREEN_CONTENT}><LockedProductFlow /></g>
              <g className="locked-computer-scanlines" aria-hidden="true">
                <path className="locked-computer-raster" d={SCREEN_OUTLINE} fill={`url(#${scanlineId})`} />
              </g>
            </g>
          </g>
          <path className="locked-computer-reflection" d="M-97-174H48L-42-70H-97Z" />
          <path className="locked-computer-panel-seam" d={SCREEN_OUTLINE} />
        </g>
        <Solid paths={ART.chassisPort} dark />
        <Solid paths={ART.chassisPlug} />
        <Solid paths={ART.chassisBoot} dark />
        {ART.keyboardFeet.map((paths, index) => <Solid paths={paths} dark key={`keyboard-foot-${index}`} />)}
        <Solid paths={ART.keyboard} />
        <Solid paths={ART.keyboardWell} dark />
        {KEYS.map((key) => (
          <g className="locked-computer-key" data-computer-key={key.id} key={key.id}>
            <Solid paths={key.paths} />
            <path className="locked-computer-key-dish" d={key.dish} />
            <text className="locked-computer-key-legend" transform={key.legendPlane} textAnchor="middle" fontSize="2.5">{key.legend}</text>
          </g>
        ))}
        <g className="locked-computer-panel" transform={KEYBOARD_TOP}>
          {[-124, 124].map((x) => <circle className="locked-computer-screw" cx={x} cy="83" r="0.55" key={x} />)}
        </g>
        <Solid paths={ART.keyboardPlug} />
        <Solid paths={ART.keyboardBoot} dark />
        <g className="locked-computer-cable" aria-hidden="true">
          {CABLE.map(({ d }, index) => (
            <g key={index}>
              <path className="locked-computer-cable-edge" d={d} strokeWidth={CABLE_WIDTH + 1} />
              <path className="locked-computer-cable-body" d={d} strokeWidth={CABLE_WIDTH} />
              <path className="locked-computer-cable-shine" d={d} strokeWidth={CABLE_WIDTH * 0.25} />
            </g>
          ))}
        </g>
      </svg>
      <VibeTooltip label={powered ? "关闭插画电源" : "打开插画电源"}>
        <Toggle
          aria-label="电脑电源"
          pressed={powered}
          className="locked-computer-power"
          onPressedChange={togglePower}
          style={{ left: `${POWER_POINT[0] / 6.8}%`, top: `${POWER_POINT[1] / 6}%` }}
        />
      </VibeTooltip>
    </div>
  );
}
