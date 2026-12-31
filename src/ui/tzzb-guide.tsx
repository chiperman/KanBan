"use client";

import { tzzbClientName } from "@/shared/tzzb-preview";
import { useState } from "react";
import { VibeButton, VibeLink } from "./vibe/vibe-button";
import { VibeDialog } from "./vibe/vibe-dialog";
import { VibeIcon } from "./vibe/vibe-icon";

export const tzzbManagement = "https://tzzb.10jqka.com.cn/pc/index.html#/mcpConnect";

export function TzzbInstructions({ full = false }: { full?: boolean }) {
  return (
    <ol className="tzzb-instructions">
      <li>
        <strong>在 KanBan 发起只读连接</strong>
        <p>点「下一步」核对权限，再点「授权并连接」。仅申请短期只读授权，到期后需重新授权。连接后自动同步各账户资产。</p>
      </li>
      <li>
        <strong>核对应用名和权限</strong>
        <p>在同花顺官网登录，确认应用名为 {tzzbClientName}，权限为「仅限读取」。如有不符，请拒绝授权。</p>
      </li>
      {full && <li>
        <strong>返回 KanBan 查看连接状态</strong>
        <p>「已连接」表示授权和 MCP 连接验证通过。在来源管理同步，在资产页和总览按账户查看余额、持仓。可在「账户设置」中验证连接、重新授权或暂停全部账户同步。</p>
        <VibeLink href={tzzbManagement} target="_blank" rel="noopener noreferrer" variant="text" size="compact">
          查看已授权应用<VibeIcon name="arrow-up-right" />
        </VibeLink>
      </li>}
    </ol>
  );
}

export function TzzbGuideButton() {
  const [open, setOpen] = useState(false);
  return <>
    <VibeButton type="button" variant="text" aria-haspopup="dialog" onClick={() => setOpen(true)}>接入教程</VibeButton>
    {open && <VibeDialog title="同花顺 TZZB MCP 接入教程" titleId="tzzb-guide-title" onClose={() => setOpen(false)}
      actions={<>
        <VibeLink href="https://github.com/chiperman/KanBan/issues" variant="text" target="_blank" rel="noopener noreferrer">
          反馈问题<VibeIcon name="arrow-up-right" />
        </VibeLink>
        <VibeButton type="button" onClick={() => setOpen(false)}>关闭</VibeButton>
      </>}>
      <TzzbInstructions full />
    </VibeDialog>}
  </>;
}
