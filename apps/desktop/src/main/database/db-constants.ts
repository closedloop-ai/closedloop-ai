import { BRANCH_PUSH_METHOD_VALUES as SHARED_BRANCH_PUSH_METHOD_VALUES } from "@repo/api/src/types/session-artifact-link";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";

export const DESKTOP_AGENT_STATUS = {
  WORKING: "working",
  WAITING: "waiting",
  RUNNING: "running",
  COMPLETED: "completed",
  ERROR: "error",
} as const;

export const TERMINAL_STATUSES = `('${SESSION_STATUS.INACTIVE}', '${SESSION_STATUS.ERROR}')`;
export const TERMINAL_STATUS_SET = new Set<string>([
  SESSION_STATUS.INACTIVE,
  SESSION_STATUS.ERROR,
]);
export const CLAUDE_NATIVE_SUBAGENT_STEM_PATTERN = /^agent-[A-Za-z0-9_-]+$/;
export const MAX_SESSION_PAGE_LIMIT = 100;
export const DEFAULT_SESSION_PAGE_LIMIT = 25;

export const MAX_DASHBOARD_PLAN_PAGE_LIMIT = 100;

export const MAX_DASHBOARD_PULL_REQUEST_PAGE_LIMIT = 100;
export const COMPACTION_RE =
  /compact|compress|context.*(reduc|truncat|summar)/i;
export const WAITING_INPUT_RE =
  /needs your permission|waiting for your input|is waiting|requires approval|permission to use/i;
export const RECENT_ACTIVITY_MS = 10 * 60 * 1000;
export const MAX_EVENT_DATA_BYTES = 64 * 1024;

export const BRANCH_WRITE_METHOD_VALUES = [
  "git_push",
  "gh_pr_create",
  "git_commit",
] as const;

export const BRANCH_PUSH_METHOD_VALUES = SHARED_BRANCH_PUSH_METHOD_VALUES;

export function sqlStringList(values: readonly string[]): string {
  return values.map((value) => `'${value.replaceAll("'", "''")}'`).join(", ");
}

export const EVENT_INSERT_PARAM_CAP = 900;

export const SESSION_STARTED_AT_BOUNDS_EXPR =
  "(CASE WHEN s.started_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*' THEN strftime('%Y-%m-%dT%H:%M:%fZ', s.started_at) ELSE NULL END)";

export const COLLECTION_VIOLATION_SESSION_PREFIX = "mutual-exclusivity:";

export function jsonIdListInSql(column: string): string {
  return `${column} IN (SELECT value FROM json_each(?))`;
}

export const REPOSITORY_PAIR_KEY_EXPR =
  "COALESCE(s.cwd, '') || CHAR(31) || TRIM(COALESCE(s.repo_full_name, ''))";
