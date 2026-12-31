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
        <strong>在手机「同花顺投资账本」里同步持仓</strong>
        <p>首次使用选「添加账户 → 股票 → 华林证券」。打开该账户的持仓页，点底部「同步」或右上角「… → 同步」，核对持仓和资金。</p>
      </li>
      <li>
        <strong>让电脑端能读取最新持仓</strong>
        <p>如果账户还没上传或刚有交易，在手机投资账本选择「电脑查看 → 上传数据」。已上传的账户可直接在 KanBan 发起授权。</p>
        {full && <VibeLink href={tzzbManagement} target="_blank" rel="noopener noreferrer" variant="text" size="compact">
          查看电脑端同步时间（可选）<VibeIcon name="arrow-up-right" />
        </VibeLink>}
      </li>
      {full && <>
        <li>
          <strong>从 KanBan 发起授权</strong>
          <p>首次连接时，在「资产 → 添加账户」选「同花顺」，点「下一步」，核对读取方式后发起授权。已有连接到期时，在「管理连接」点「重新授权」。两种操作都要先核对读取方式。若电脑端只有一个未标注券商的普通账户，请在核实归属后勾选确认。</p>
          <p>用手机上的同一账号登录。核对应用名 {tzzbClientName(process.env.NODE_ENV === "production")}，在「允许读取的数据」下确认「仅限读取」，再点「同意并连接」。无需向 KanBan 提供券商密码或令牌。</p>
        </li>
        <li>
          <strong>返回 KanBan 核对结果</strong>
          <p>看到「市值核对一致」后，核对股数和可用资金。若提示持仓明细未通过核对，总资产仍按原始账本保留，但持仓金额不会用于长桥重估；请在手机账本重新同步并上传。市值变动不代表券商已同步。若「同花顺同步于」早于最近一次成交或转账，请重复前两步，再点「重新读取」。</p>
        </li>
      </>}
    </ol>
  );
}

export function TzzbGuideButton() {
  const [open, setOpen] = useState(false);
  return <>
    <VibeButton type="button" variant="text" aria-haspopup="dialog" onClick={() => setOpen(true)}>接入教程</VibeButton>
    {open && <VibeDialog title="同花顺接入教程" titleId="tzzb-guide-title" onClose={() => setOpen(false)}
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
