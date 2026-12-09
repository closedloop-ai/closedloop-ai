import { sessionSortsNarrowLastActivity } from "@repo/api/src/types/session-list-query-capabilities";

export const LocalSessionSortColumn = {
  Status: "status",
  Repo: "repo",
  Harness: "harness",
  Model: "model",
  User: "user",
  Cost: "cost",
  Priority: "priority",
  Autonomy: "autonomy",
  Duration: "duration",
  Started: "started",
  Updated: "updated",
  LastActivity: "lastActivity",
} as const;
export type LocalSessionSortColumn =
  (typeof LocalSessionSortColumn)[keyof typeof LocalSessionSortColumn];

export function isLocalSessionSortColumn(
  column: string
): column is LocalSessionSortColumn {
  return LOCAL_SESSION_SORT_COLUMNS.has(column);
}

const LOCAL_SESSION_SORT_COLUMNS = new Set<string>(
  Object.values(LocalSessionSortColumn)
);

export type SessionSortRuleEntry = { column: string; dir: "asc" | "desc" };

export function sessionOrderingRules(
  rules: readonly SessionSortRuleEntry[]
): readonly SessionSortRuleEntry[] {
  return rules.length > 1 &&
    sessionSortsNarrowLastActivity(rules.map((rule) => rule.column))
    ? [...rules, STARTED_DESC]
    : rules;
}

const STARTED_DESC: SessionSortRuleEntry = {
  column: LocalSessionSortColumn.Started,
  dir: "desc",
};
