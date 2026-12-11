export const AgentSessionOrigin = {
  DesktopSync: "DESKTOP_SYNC",
  Loop: "LOOP",
} as const;
export type AgentSessionOrigin =
  (typeof AgentSessionOrigin)[keyof typeof AgentSessionOrigin];
