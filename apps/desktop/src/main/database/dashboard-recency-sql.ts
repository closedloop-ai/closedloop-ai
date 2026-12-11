import { toolInvocationPredicate } from "./db-helpers.js";
import {
  allOrNothingCanonicalSortSql,
  canonicalRankingKeySql,
} from "./session-timestamp-form.js";

export type SqliteToolRow = {
  tool_name: string;
  invocation_count: bigint;
  session_count: bigint;
  last_used_at: string | null;
  last_used_sort: string | null;
};

export const TOOL_SUMMARY_SQL = `
  SELECT tool_name,
    COUNT(*) AS invocation_count,
    COUNT(DISTINCT session_id) AS session_count,
    created_at AS last_used_at,
    MAX(last_used_sort) AS last_used_sort
  FROM (
    SELECT
      tool_name,
      session_id,
      created_at,
      ${allOrNothingCanonicalSortSql("canonical_created_at", "created_at", "PARTITION BY tool_name")} AS last_used_sort
    FROM (
      SELECT
        tool_name,
        session_id,
        created_at,
        ${canonicalRankingKeySql("created_at")} AS canonical_created_at
      FROM events
      WHERE ${toolInvocationPredicate("tool_name")}
    )
  )
  GROUP BY tool_name
  ORDER BY invocation_count DESC, tool_name ASC
`;
