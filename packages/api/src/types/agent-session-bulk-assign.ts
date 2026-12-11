export const AgentSessionBulkAssignField = {
  Project: "project",
} as const;

export type AgentSessionBulkAssignField =
  (typeof AgentSessionBulkAssignField)[keyof typeof AgentSessionBulkAssignField];
