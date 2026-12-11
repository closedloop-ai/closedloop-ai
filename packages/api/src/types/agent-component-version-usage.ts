import type { VersionSpend } from "../utils/version-spend.js";
import type { CohortDeliveryMetrics } from "./analytics.js";

export const MAX_VERSION_USAGE_ENTRIES = 4;

export type AgentComponentVersionUsage = {
  hash: string;
  definitionHash?: string;
  invocations: number | null;
  sessions: number | null;
  locPerDollar: number | null;
  truncated: boolean;
} & CohortDeliveryMetrics &
  VersionSpend;

export type AgentComponentUsageSlice = {
  invocations: number | null;
  sessions: number | null;
};

export type AgentComponentUsageAttribution = {
  unversioned: AgentComponentUsageSlice;
  versioned: AgentComponentUsageSlice;
  truncated: boolean;
};

export type AgentComponentVersionUsageResponse = {
  entries: AgentComponentVersionUsage[];
  attribution: AgentComponentUsageAttribution;
};
