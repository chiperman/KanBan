import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { usePortfolioNavigation } from "./portfolio-navigation-context";

// 首屏 HTML 可以先于 React 到达。仅接管工作台的普通主导航，脚本未能加载时仍可打开原链接。
const PORTFOLIO_BOOTSTRAP = `(() => {
  const script = document.currentScript;
  const timeout = 2000;
  let target, timer, feedback;
  function finish() {
    delete script.takeDestination;
    document.removeEventListener("click", choose, true);
    clearTimeout(timer);
    feedback?.cancel();
    return target;
  }
  function choose(event) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest?.("nav a[data-portfolio-tab]:not([target]):not([download])");
    if (!link || link.origin !== location.origin || link.search || link.hash) return;
    event.preventDefault();
    target = link.pathname;
    clearTimeout(timer);
    feedback?.cancel();
    if (link.href === location.href) return;
    timer = setTimeout(() => location.assign(finish()), timeout);
    feedback = link.animate?.([{ opacity: .55 }, { opacity: .55 }], timeout);
  }
  script.takeDestination = finish;
  document.addEventListener("click", choose, true);
})();`;

type NavigationScript = HTMLScriptElement & { takeDestination?(): string | undefined };

const subscribe = () => () => {};

export function InitialPortfolioNavigation() {
  // 只有直达页面的首屏需要预接管。站内返回时浏览器不会执行动态插入的 script。
  const hydrating = useSyncExternalStore(subscribe, () => false, () => true);
  const [initial] = useState(hydrating);
  const navigate = usePortfolioNavigation();
  const script = useRef<NavigationScript>(null);
  useEffect(() => {
    const element = script.current;
    // Next 在上层的 effect 中接管 history，等本轮挂载结束再交接最后一次选择。
    queueMicrotask(() => {
      const href = element?.takeDestination?.();
      if (href && element?.isConnected) navigate?.(href);
    });
  }, [navigate]);
  if (!initial) return null;
  return <script ref={script} dangerouslySetInnerHTML={{ __html: PORTFOLIO_BOOTSTRAP }} />;
}
