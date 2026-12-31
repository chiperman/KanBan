import { SourceDirectoryState } from "@/ui/source-directory-state";
import { Suspense, type ReactNode } from "react";

export default function AssetSourcesLayout({ children }: { children: ReactNode }) {
  // 来源异步读取触发 notFound 时，保留根布局已输出的主题引导脚本。
  return <SourceDirectoryState><Suspense fallback={null}>{children}</Suspense></SourceDirectoryState>;
}
