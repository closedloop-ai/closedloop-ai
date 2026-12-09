export const AgentSessionUsageAttribution = {
  Include: "include",
  Omit: "omit",
} as const;

export type AgentSessionUsageAttribution =
  (typeof AgentSessionUsageAttribution)[keyof typeof AgentSessionUsageAttribution];

export const AGENT_SESSION_USAGE_ATTRIBUTION_OPTIONS = Object.values(
  AgentSessionUsageAttribution
);
