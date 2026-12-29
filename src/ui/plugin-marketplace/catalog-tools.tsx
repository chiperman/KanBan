import { FileInput, FileInputTrigger } from "@ui-sdk/react/file-input";
import { Popover, PopoverContent, PopoverTrigger } from "@ui-sdk/react/popover";
import { useState } from "react";

import { useNarrowViewport } from "@/ui/vibe/use-narrow-viewport";
import { VibeButton, VibeButtonSurface, VibeLink } from "@/ui/vibe/vibe-button";
import { VibeIcon } from "@/ui/vibe/vibe-icon";

export function PluginCatalogTools({
  repository, blocked, checking, refresh, openGitHub, inspect, reject,
}: {
  repository: string;
  blocked: boolean;
  checking: boolean;
  refresh(): void;
  openGitHub(): void;
  inspect(file: File): void;
  reject(): void;
}) {
  const narrow = useNarrowViewport();
  const [installOpen, setInstallOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const repo = `https://github.com/${repository}`;

  return <div className="plugin-marketplace__tools">
    <Popover open={installOpen} onOpenChange={setInstallOpen}>
      <PopoverTrigger disabled={blocked} render={
        <VibeButtonSurface id="plugin-install-trigger" aria-label="安装插件" shape={narrow ? "square" : "default"}>
          <VibeIcon name="plus" />
          {!narrow && <span>安装插件</span>}
        </VibeButtonSurface>
      } />
      <PopoverContent aria-label="选择安装方式" className="workbench-tools-panel"
        align="end" sideOffset={8} collisionPadding={12}>
        <VibeButton variant="text" disabled={blocked}
          onClick={() => { setInstallOpen(false); openGitHub(); }}>
          从 GitHub 安装
        </VibeButton>
        <FileInput
          accept=".tar.gz,application/gzip"
          announcement={() => null}
          className="plugin-marketplace__local-import"
          disabled={blocked}
          onReject={() => { setInstallOpen(false); reject(); }}
          onValueChange={([file]) => {
            if (!file) return;
            setInstallOpen(false);
            inspect(file);
          }}
        >
          <FileInputTrigger render={<VibeButtonSurface variant="text">导入本地插件包</VibeButtonSurface>} />
        </FileInput>
      </PopoverContent>
    </Popover>
    <Popover open={moreOpen} onOpenChange={setMoreOpen}>
      <PopoverTrigger render={
        <VibeButtonSurface shape="square" aria-label="更多操作">
          <VibeIcon name="more" />
        </VibeButtonSurface>
      } />
      <PopoverContent aria-label="插件目录操作" className="workbench-tools-panel"
        align="end" sideOffset={8} collisionPadding={12}>
        <VibeButton variant="text" disabled={checking}
          onClick={() => { setMoreOpen(false); refresh(); }}>
          <VibeIcon name="refresh" />{checking ? "正在刷新…" : "刷新目录"}
        </VibeButton>
        <VibeLink href={`${repo}/blob/main/docs/operations/plugin-development.md#创建和验证`}
          target="_blank" rel="noreferrer" variant="text" onClick={() => setMoreOpen(false)}>
          开发与上架插件<VibeIcon name="arrow-up-right" />
        </VibeLink>
        <VibeLink href={`${repo}/issues`} target="_blank" rel="noreferrer" variant="text"
          onClick={() => setMoreOpen(false)}>
          问题反馈<VibeIcon name="arrow-up-right" />
        </VibeLink>
      </PopoverContent>
    </Popover>
  </div>;
}
