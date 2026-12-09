export const SESSION_SORT_RULE_SEPARATOR = ":";

export const SESSION_SORT_RULES_QUERY_PARAM = "sorts";

export type SessionSortRuleParts = {
  column: string;
  dir: string;
};

export function formatSessionSortRule(column: string, dir: string): string {
  return `${column}${SESSION_SORT_RULE_SEPARATOR}${dir}`;
}

export function parseSessionSortRule(raw: string): SessionSortRuleParts | null {
  const separatorIndex = raw.indexOf(SESSION_SORT_RULE_SEPARATOR);
  if (separatorIndex <= 0) {
    return null;
  }
  const column = raw.slice(0, separatorIndex);
  const dir = raw.slice(separatorIndex + SESSION_SORT_RULE_SEPARATOR.length);
  if (dir.length === 0) {
    return null;
  }
  return { column, dir };
}
