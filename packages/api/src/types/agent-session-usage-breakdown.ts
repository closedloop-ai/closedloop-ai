import type { SessionPrPurpose } from "./session-artifact-link.js";

export type AgentSessionToolBreakdown = {
  toolName: string;
  invocationCount: number;
  errorCount: number;
  sessionCount: number;
};

export type AgentSessionAgentTypeBreakdown = {
  agentType: string;
  count: number;
  successCount: number;
  failedCount: number;
  avgDurationMs: number | null;
};

export type AgentSessionAgentRosterIncompleteness = {
  unreadableAgents: number | null;
  affectedSessions: number;
};

export type AgentSessionRepositoryBreakdown = {
  repositoryFullName: string;
  sessionCount: number;
  inputTokens: number;
  outputTokens: number;
  estimatedCost: number;
  errorCount: number;
};

export type AgentSessionUsageByBranch = {
  branchArtifactId: string;
  repositoryFullName: string | null;
  branchName: string | null;
  sessionCount: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  estimatedCost: number;
};

export type AgentSessionUsageByPr = {
  repositoryFullName: string;
  prNumber: number;
  prTitle: string | null;
  branchArtifactId: string;
  purpose: SessionPrPurpose;
  purposeLabel: string;
  sessionCount: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  estimatedCost: number;
};

export type AgentSessionProjectBreakdown = {
  projectId: string;
  projectName: string;
  projectSlug: string | null;
  sessionCount: number;
  inputTokens: number;
  outputTokens: number;
  estimatedCost: number;
};
