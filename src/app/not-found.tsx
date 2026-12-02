import type { Metadata } from "next";

import { VibeLink } from "@/ui/vibe/vibe-button";

export const metadata: Metadata = {
  title: "页面不存在｜个人资产看板",
};

export default function NotFound() {
  return (
    <div className="page page-setup">
      <main
        className="setup-panel vibe-auth-surface page-not-found-panel"
        data-vibe-surface="auth-panel"
      >
        <p className="not-found-code">404</p>
        <h1 className="setup-title">页面不存在</h1>
        <p className="setup-copy">
          链接可能已失效，或对应的资产来源已被删除。
        </p>
        <div className="not-found-actions">
          <VibeLink href="/" variant="primary">返回总览</VibeLink>
          <VibeLink href="/assets" variant="text">查看资产</VibeLink>
        </div>
      </main>
    </div>
  );
}
