import { AgentComponentSortKey } from "@repo/api/src/types/agent-component";

const AGENTS_COLUMN_SORT_KEYS: Record<string, AgentComponentSortKey> = {
  harness: AgentComponentSortKey.Harness,
  invocations: AgentComponentSortKey.Invocations,
  metric: AgentComponentSortKey.Metric,
  name: AgentComponentSortKey.Name,
  sessions: AgentComponentSortKey.Sessions,
  source: AgentComponentSortKey.Source,
  type: AgentComponentSortKey.Type,
};

export function agentsColumnSortKey(columnId: string): AgentComponentSortKey {
  return AGENTS_COLUMN_SORT_KEYS[columnId] ?? AgentComponentSortKey.Name;
}
