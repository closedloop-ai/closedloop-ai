import { formatSessionSortRule } from "@repo/api/src/types/agent-session-sort";
export const SessionSortKey = {
  User: "user",
  Status: "status",
  Repo: "repo",
  Harness: "harness",
  Model: "model",
  Autonomy: "autonomy",
  Duration: "duration",
  Cost: "cost",
  Started: "started",
  Updated: "updated",
  LastActivity: "lastActivity",
} as const;
export type SessionSortKey =
  (typeof SessionSortKey)[keyof typeof SessionSortKey];

export const OWNER_COLUMN_ID = "owner";

export function columnIdToSessionSortKey(columnId: string): string {
  return columnId === OWNER_COLUMN_ID ? SessionSortKey.User : columnId;
}

export function sessionSortKeyToColumnId(sortBy: string | null): string | null {
  return sortBy === SessionSortKey.User ? OWNER_COLUMN_ID : sortBy;
}

export const SessionSortDir = {
  Asc: "asc",
  Desc: "desc",
} as const;
export type SessionSortDir =
  (typeof SessionSortDir)[keyof typeof SessionSortDir];

export function toSessionSortRuleParams(
  rules: readonly { fieldId: string; direction: SessionSortDir }[]
): string[] {
  return rules.map((rule) =>
    formatSessionSortRule(
      columnIdToSessionSortKey(rule.fieldId),
      rule.direction
    )
  );
}

export type SessionSortRule = {
  direction: SessionSortDir;
  fieldId: SessionSortKey;
};
