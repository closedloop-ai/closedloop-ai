export type SessionRow = {
  id: string;
  name: string | null;
  status: string;
  cwd: string | null;
  model: string | null;
  startedAt: string | null;
  updatedAt: string | null;
  endedAt: string | null;
  awaitingInputSince: string | null;
  metadata: string | null;
  harness: string | null;
  billingMode: string | null;
  userId: string | null;
  organizationId: string | null;
};

export type AgentRow = {
  id: string;
  sessionId: string;
  name: string | null;
  type: string | null;
  subagentType: string | null;
  status: string;
  task: string | null;
  currentTool: string | null;
  startedAt: string | null;
  updatedAt: string | null;
  endedAt: string | null;
  awaitingInputSince: string | null;
  parentAgentId: string | null;
  metadata: string | null;
};

export type EventRow = {
  id: string;
  sessionId: string;
  agentId: string | null;
  eventType: string;
  toolName: string | null;
  summary: string | null;
  data: string | null;
  createdAt: string | null;
};

export type DashboardSummary = {
  totalSessions: number;
  activeSessions: number;
  totalAgents: number;
  totalEvents: number;
  eventTypeCount: number;
  totalTokens: number;
  recentSessions: Array<{
    id: string;
    name: string | null;
    status: string;
    model: string | null;
    cwd: string | null;
    startedAt: string | null;
  }>;
};

export interface SessionWithAgents extends SessionRow {
  agentCount: number;
  eventCount: number;
  totalTokens: number;
  estimatedCostUsd?: number;
}

export type SessionPageRequest = {
  limit?: number;
  offset?: number;
  status?: string;
  q?: string;
};

export type SessionPage = {
  sessions: SessionWithAgents[];
  total: number;
  limit: number;
  offset: number;
};

export type KanbanPages = Record<string, SessionPage>;

export interface EventWithSession extends EventRow {
  sessionName: string | null;
}

export type TokenAnalytics = {
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheReadTokens: number;
  totalCacheWriteTokens: number;
  windowDays: number;
  byModel: Array<{
    model: string;
    inputTokens: number;
    outputTokens: number;
    sessions: number;
    estimatedCostUsd?: number;
  }>;
  byDay: Array<{
    day: string;
    inputTokens: number;
    outputTokens: number;
    estimatedCostUsd?: number;
  }>;
};

export type EventCountByType = {
  eventType: string;
  count: number;
};

export type ToolUsageItem = {
  toolName: string;
  count: number;
};

export type DailyEventCount = {
  date: string;
  count: number;
};

export type StatusCount = {
  status: string;
  count: number;
};

export type AgentTypeCount = {
  type: string;
  count: number;
};

export type AnalyticsData = {
  tokens: TokenAnalytics;
  eventsByType: EventCountByType[];
  toolUsage: ToolUsageItem[];
  dailyEvents: DailyEventCount[];
  sessionsByStatus: StatusCount[];
  agentsByStatus: StatusCount[];
  agentsByType: AgentTypeCount[];
  totalSessions: number;
  totalAgents: number;
  totalEvents: number;
};

export type WorkflowQueryData = {
  stats: {
    totalSessions: number;
    totalAgents: number;
    totalSubagents: number;
    avgSubagents: number;
    successRate: number;
    avgDepth: number;
    avgDurationSec: number;
    totalCompactions: number;
    avgCompactions: number;
  };
  orchestration: {
    sessionCount: number;
    mainCount: number;
    subagentTypes: Array<{
      subagentType: string;
      count: number;
      completed: number;
      errors: number;
    }>;
    outcomes: Array<{ status: string; count: number }>;
    compactions: { total: number; sessions: number };
  };
  effectiveness: Array<{
    subagentType: string;
    total: number;
    completed: number;
    errors: number;
    sessions: number;
    successRate: number;
    avgDuration: number | null;
    trend: number[];
  }>;
};

export type AgentHierarchyNode = {
  agentId: string;
  name: string | null;
  type: string | null;
  subagentType: string | null;
  status: string;
  task: string | null;
  currentTool: string | null;
  children: AgentHierarchyNode[];
  events: Array<{
    eventType: string;
    toolName: string | null;
    summary: string | null;
    createdAt: string | null;
  }>;
};

export type DashboardSkillSummary = {
  id: string;
  packId: string | null;
  name: string;
  harness: string;
  description: string | null;
  installPath: string | null;
  invocationCount: number;
  lastUsedAt: string | null;
};

export type DashboardToolSummary = {
  toolName: string;
  invocationCount: number;
  sessionCount: number;
  lastUsedAt: string | null;
};

export type DashboardSubAgentSummary = {
  subagentType: string;
  total: number;
  completed: number;
  errors: number;
  sessions: number;
  lastUsedAt: string | null;
};

export type DashboardPlanSummary = {
  id: string;
  sessionId: string | null;
  title: string;
  source: string | null;
  content: string;
  timestamp: string | null;
  harness: string | null;
  cwd: string | null;
};

export type DashboardListWindow = {
  limit?: number;
  offset?: number;
};

export type DashboardPullRequestSummary = {
  id: string;
  sessionId: string | null;
  sessionName: string | null;
  prUrl: string;
  prNumber: number;
  repoFullName: string;
  branchName: string | null;
  headSha: string | null;
  title: string | null;
  harness: string | null;
  observedAt: string | null;
};

export type DashboardCoreFeatures = {
  skills: DashboardSkillSummary[];
  tools: DashboardToolSummary[];
  subagents: DashboardSubAgentSummary[];
  plans: DashboardPlanSummary[];
  pullRequests: DashboardPullRequestSummary[];
};

export type SkillWithInvocations = {
  skillId: string;
  packId: string | null;
  name: string;
  harness: string | null;
  description: string | null;
  invocationCount: number;
  lastUsedAt: string | null;
};

export type SkillInvocation = {
  eventId: string;
  sessionId: string;
  sessionName: string | null;
  harness: string | null;
  model: string | null;
  createdAt: string | null;
};

export type PrRecord = {
  id: string;
  sessionId: string | null;
  prUrl: string;
  prNumber: number | null;
  repoFullName: string | null;
  branchName: string | null;
  headSha: string | null;
  title: string | null;
  harness: string | null;
  observedAt: string | null;
  createdAt: string | null;
};

export type PrStats = {
  totalPrs: number;
  sessionsWithPrs: number;
  repos: number;
};

export type PrSessionGroup = {
  sessionId: string;
  sessionName: string | null;
  cwd: string | null;
  harness: string | null;
  startedAt: string | null;
  prs: PrRecord[];
};
