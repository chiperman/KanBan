import type { ReactNode } from "react";
import type { InvestmentBookId } from "@/domain/investment-books";
import type { InvestmentPeriod } from "@/domain/investment-periods";
import { VibeButton } from "../vibe/vibe-button";

export type PeriodActions = {
  opening(id: InvestmentBookId): void;
  valuation(id: InvestmentBookId, day: string): void;
  canRecord(id: InvestmentBookId, day: string): boolean;
  importHistory(id?: InvestmentBookId): void;
  settings(): void;
  manage(): void;
};

export function PeriodNotice({ result, actions, children }: {
  result: InvestmentPeriod;
  actions: PeriodActions;
  children?: ReactNode;
}) {
  const { period, rows, profit, returnRatio } = result;
  const active = rows.filter(row => row.active);
  const missing = active.filter(row => row.issue);
  const combined = active.length > 1;
  const unavailable = combined ? "暂时无法汇总收益" : "暂时无法计算收益";
  let message: string;
  let action: ReactNode;
  if (!active.length) {
    message = "这个区间还没有账本记录。";
    action = <VibeButton type="button" variant="text" size="compact" onClick={actions.settings}>账本设置</VibeButton>;
  } else if (missing.length) {
    const reasons = missing.map(row => {
      const name = row.book.name;
      switch (row.issue) {
        case "unassigned": return "请先核对上方的旧资金归属";
        case "erased": return name + "已删除来源的历史估值无法核对";
        case "join-funding": return name + "入金与来源纳入可能重复，请更正入金并核对关联";
        case "scope": return name + "范围变更缺少估值，请更新来源或核对纳入日期";
        case "funding-rate": return name + "缺少结单汇率";
        case "opening": return name + "未设置期初本金";
        case "before-opening": return "区间起点早于" + name + "期初本金日";
        case "valuation": {
          const dates = [];
          if (row.openingBalance === null) dates.push(period.start);
          if (row.total === null && !dates.includes(period.end)) dates.push(period.end);
          return name + "缺少 " + dates.join(" 和 ") + " 的估值";
        }
      }
    });
    message = [...new Set(reasons)].join("，") + "，" + unavailable + "。";
    const next = missing.find(row => row.issue === "opening" || row.issue === "valuation") ?? missing[0];
    const { id, name } = next.book;
    if (next.issue === "opening") {
      action = <VibeButton type="button" variant="text" size="compact" onClick={() => actions.opening(id)}>
        设置{missing.length > 1 && name}期初本金
      </VibeButton>;
    } else if (next.issue === "valuation") {
      const day = next.openingBalance === null ? period.start : period.end;
      const ambiguous = missing.length > 1 || (next.openingBalance === null && next.total === null);
      action = actions.canRecord(id, day) ?
        <VibeButton type="button" variant="text" size="compact" onClick={() => actions.valuation(id, day)}>
          {ambiguous ? `补录${name} ${day}` : "补录资产金额"}
        </VibeButton> :
        <VibeButton type="button" variant="text" size="compact" onClick={() => actions.importHistory(id)}>
          导入{name}历史
        </VibeButton>;
    } else if (next.issue !== "unassigned") {
      action = <VibeButton type="button" variant="text" size="compact" onClick={actions.manage}>核对记录</VibeButton>;
    }
  } else if (result.missingFX && combined) {
    message = "缺少 " + period.end + " 的折算汇率，暂时无法汇总不同币种的收益。";
  } else if (profit === null) {
    message = "请选择两个不同的估值日期。";
  } else if (returnRatio === null) {
    message = "区间不足一天或加权本金不为正，暂无收益率。";
  } else {
    return null;
  }
  return <div className="earnings-note" role="status">
    <span>{message}</span>{action}{children}
  </div>;
}
