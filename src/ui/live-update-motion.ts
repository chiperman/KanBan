import { createContext, useContext, useLayoutEffect, useRef } from "react";

// 仅当本次提交包含新报价时缩短过渡。筛选、切换区间和币种仍使用原时长。
export const LiveUpdateBatch = createContext<ReadonlyMap<string, unknown> | null>(null);

export function useMotionDuration(duration: number) {
  const batch = useContext(LiveUpdateBatch);
  const previous = useRef(batch);
  const milliseconds = useRef(duration);
  useLayoutEffect(() => {
    milliseconds.current = batch && batch !== previous.current ? Math.min(duration, 180) : duration;
    previous.current = batch;
  });
  return milliseconds;
}
