export type AssistantProfile = {
  version: string | null;
  preferences: string;
  currency: "USD" | "CNY" | "HKD";
  reports: "off" | "daily" | "weekly" | "both";
  concentration: number | null;
  loss: number | null;
};
export const emptyProfile: AssistantProfile = {
  version: null,
  currency: "USD",
  preferences: "",
  reports: "off",
  concentration: null,
  loss: null,
};

export type AssistantBulletin = {
  id: string;
  at: string;
  title: string;
  detail: string;
  question: string;
  seen: boolean;
};
export const monitoringEnabled = (profile: AssistantProfile) =>
  profile.reports !== "off" || profile.concentration !== null || profile.loss !== null;
export type InboxState = { enabled: boolean; unread: number; items?: AssistantBulletin[] };
export const ASSISTANT_INBOX_CHANGED = "kanban:assistant-inbox";
