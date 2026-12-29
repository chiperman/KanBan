import { VibeLink } from "../vibe/vibe-button";
import { VibeIcon } from "../vibe/vibe-icon";

// 只打开项目反馈入口。对话、模型地址、错误信息和账户数据都不附在链接中。
export function AssistantFeedback() {
  return <VibeLink href="https://github.com/chiperman/KanBan/issues" target="_blank" rel="noopener noreferrer"
    variant="text" size="compact" prefetch={false} title="前往 GitHub 反馈，请勿提交密钥或个人资产信息">
    <VibeIcon name="arrow-up-right" still />反馈问题
  </VibeLink>;
}
