import { AsyncLocalStorage } from "node:async_hooks";

// 普通刷新和正式日结各自拥有独立轮次，即使两者同时启动、时间戳相同。
const round = new AsyncLocalStorage<object>();
export const currentQuoteRound = () => round.getStore();
export function withQuoteRound<T>(run: () => Promise<T>): Promise<T> {
  return round.run({}, run);
}
