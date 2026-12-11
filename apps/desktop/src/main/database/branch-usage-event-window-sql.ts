import { CANONICAL_UTC_TIMESTAMP_GLOB_SQL } from "./session-timestamp-form.js";

export type BranchUsageEventWindowBounds = {
  startIso?: string;
  endIso?: string;
};

export const CANONICAL_INSTANT_RE =
  /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):\d{2}:\d{2}\.\d{3}Z$/;

export function branchUsageEventWindowSql(
  bounds: BranchUsageEventWindowBounds | undefined,
  params: unknown[]
): string {
  const placeholder = () => `$${params.length + 1}`;
  const inWindow: string[] = [];
  if (bounds?.startIso && CANONICAL_INSTANT_RE.test(bounds.startIso)) {
    inWindow.push(`te.created_at >= ${placeholder()}`);
    params.push(bounds.startIso);
  }
  if (bounds?.endIso && CANONICAL_INSTANT_RE.test(bounds.endIso)) {
    inWindow.push(`te.created_at <= ${placeholder()}`);
    params.push(bounds.endIso);
  }
  if (inWindow.length === 0) {
    return "";
  }
  return `AND (
           te.created_at IS NULL
           OR te.created_at NOT GLOB ${CANONICAL_UTC_TIMESTAMP_GLOB_SQL}
           OR substr(te.created_at, 12, 2) > '23'
           OR strftime('%Y-%m-%dT%H:%M:%fZ', te.created_at) IS NOT te.created_at
           OR (${inWindow.join(" AND ")})
         )`;
}
