import type { FlowStep } from "./shared";

const steps = [
  { id: "choose", label: "来源" },
  { id: "configure", label: "配置" },
  { id: "preview", label: "确认" },
] as const;

export function SourceFlowSteps({ step, reauthorizing = false }: { step: FlowStep; reauthorizing?: boolean }) {
  return (
    <ol aria-label="来源接入步骤" className="asset-source-flow__steps">
      {steps.slice(reauthorizing ? 1 : 0).map(({ id, label }, index) =>
        <li key={id} aria-current={id === step ? "step" : undefined} data-current={id === step ? "true" : undefined}>
          {index + 1} {label}
        </li>
      )}
    </ol>
  );
}
