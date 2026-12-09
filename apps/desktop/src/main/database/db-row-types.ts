import type { Priority } from "@repo/api/src/types/common";
import type { SessionPR } from "../agent-sync/agent-session-sync-contract.js";

type SqliteSessionRow = {
  id: string;
  name: string | null;
  name_override?: string | null;
  priority: Priority | null;
  status: string;
  cwd: string | null;
  repo_full_name: string | null;
  model: string | null;
  started_at: string;
  updated_at: string;
  last_activity_at?: string | null;
  ended_at: string | null;
  awaiting_input_since: string | null;
  created_at?: string | null;
  ends_with_error: number | null;
  metadata: string | null;
  harness: string | null;
  billing_mode: string | null;
  user_id: string | null;
  organization_id: string | null;
  owner_basis?: string | null;
  definition_write_hashes?: string | null;
  cost_usd_estimated: number | null;
  cost_currency: string | null;
  cost_source: string | null;
  authoritative_cost_usd?: unknown;
  data_revision: number;
};

type SqliteAgentRow = {
  id: string;
  session_id: string;
  name: string;
  type: string;
  subagent_type: string | null;
  status: string;
  current_tool: string | null;
  started_at: string;
  updated_at: string;
  ended_at: string | null;
  awaiting_input_since: string | null;
  parent_agent_id: string | null;
  metadata: string | null;
};

type SqliteEventRow = {
  id: string;
  session_id: string;
  agent_id: string | null;
  event_type: string;
  tool_name: string | null;
  summary: string | null;
  data: string | null;
  created_at: string;
};

type SqliteTokenUsageRow = {
  session_id: string;
  model: string;
  input_tokens: unknown;
  output_tokens: unknown;
  cache_read_tokens: unknown;
  cache_write_tokens: unknown;
  cache_write_5m_tokens?: unknown;
  cache_write_1h_tokens?: unknown;
  baseline_input?: unknown;
  baseline_output?: unknown;
  baseline_cache_read?: unknown;
  baseline_cache_write?: unknown;
  created_at: string | null;
  cost_usd_estimated: number | null;
};

type SqliteTokenEventRow = {
  session_id: string;
  transport_id: string | null;
  model: string;
  created_at: string;
  input_tokens: unknown;
  output_tokens: unknown;
  cache_read_tokens: unknown;
  cache_write_tokens: unknown;
  cache_write_5m_tokens?: unknown;
  cache_write_1h_tokens?: unknown;
  cost_usd_estimated: number | null;
  input_cost_usd_estimated: number | null;
  output_cost_usd_estimated: number | null;
  cache_read_cost_usd_estimated: number | null;
  cache_creation_cost_usd_estimated: number | null;
  source_identity?: string | null;
  cost_summary?: string | null;
  agent_id?: string | null;
};

type SqliteSessionAnalyticsRow = {
  session_id: string;
  started_at: string | null;
  started_day: string | null;
  status: string | null;
  harness: string | null;
  is_human: number;
  human_turns: number;
  agent_turns: number;
  event_count: number;
  tool_invocations: number;
  error_events: number;
  input_tokens: unknown;
  output_tokens: unknown;
  cache_read_tokens: unknown;
  cache_write_tokens: unknown;
  est_cost: number | null;
  runtime_ms: number | null;
  updated_at: string | null;
};

type SqliteArtifactLinkRow = {
  link_id?: string;
  session_id: string;
  target_kind: string;
  slug: string | null;
  is_primary: boolean;
  method: string;
  link_evidence?: string | null;
  repo_full_name: string | null;
  pr_number: number | null;
  url: string | null;
  relation: string | null;
  sha: string | null;
  title: string | null;
  branch_name: string | null;
  priority: Priority | null;
  link_observed_at: string | null;
  link_created_at?: string | null;
  branch_published?: number | boolean | null;
  branch_is_repo_default?: number | boolean | null;
  artifact_committed_at: string | null;
  artifact_observed_at: string | null;
  artifact_last_seen_at: string | null;
  base_ref: string | null;
  pr_opened_at: string | null;
};

type SqlitePullRequestRow = {
  session_id: string;
  pr_number: number | null;
  repo_full_name: string | null;
  title: string | null;
  closed_at: string | null;
  observed_at: string | null;
};

type SqlitePullRequestLifecycleRow = {
  session_id: string;
  pr_number: number | null;
  repo_full_name: string | null;
  closed_at: string | null;
};

type SessionPrWithIdentity = SessionPR & {
  repositoryFullName?: string | null;
};

type TokenUsagePricingRow = {
  model: string;
  input_tokens: unknown;
  output_tokens: unknown;
  cache_read_tokens: unknown;
  cache_write_tokens: unknown;
  cache_write_5m_tokens?: unknown;
  cache_write_1h_tokens?: unknown;
  created_at: string | null;
  parity_eligible: unknown;
};

type SqliteComponentUsageRow = {
  session_id: string;
  component_kind: string;
  component_key: string;
  git_branch: string;
  agent_component_id: string | null;
  harness: string | null;
  invocations: number;
  error_count: number;
  component_version_hash: string | null;
  first_invoked_at: string | null;
  last_invoked_at: string | null;
};

export type {
  SessionPrWithIdentity,
  SqliteAgentRow,
  SqliteArtifactLinkRow,
  SqliteComponentUsageRow,
  SqliteEventRow,
  SqlitePullRequestLifecycleRow,
  SqlitePullRequestRow,
  SqliteSessionAnalyticsRow,
  SqliteSessionRow,
  SqliteTokenEventRow,
  SqliteTokenUsageRow,
  TokenUsagePricingRow,
};
