import {
  allOrNothingCanonicalSortSql,
  canonicalRankingKeySql,
} from "./session-timestamp-form.js";

function skillDataTextExpr(field: string): string {
  return (
    "CASE WHEN e.data IS NOT NULL AND json_valid(e.data)" +
    ` AND json_type(e.data) = 'object'` +
    ` AND json_type(e.data, '$.${field}') = 'text'` +
    ` THEN json_extract(e.data, '$.${field}') END`
  );
}

const TRIM_WHITESPACE_CHARS =
  "char(9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196," +
  " 8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279)";

function sqlNonEmptyText(expr: string): string {
  return `NULLIF(TRIM(${expr}, ${TRIM_WHITESPACE_CHARS}), '')`;
}

export type SqliteSkillRow = {
  name: string;
  harness: string;
  description: string | null;
  install_path: string | null;
  invocation_count: number | bigint;
  last_used_at: string | null;
  last_used_sort: string | null;
};

export const SKILL_SUMMARY_SQL = `
  SELECT
    name,
    harness,
    description,
    install_path,
    COUNT(*) AS invocation_count,
    created_at AS last_used_at,
    MAX(last_used_sort) AS last_used_sort
  FROM (
    SELECT
      name,
      harness,
      description,
      install_path,
      created_at,
      ${allOrNothingCanonicalSortSql("canonical_created_at", "created_at", "PARTITION BY harness, name")} AS last_used_sort
    FROM (
      SELECT
        COALESCE(
          ${sqlNonEmptyText(skillDataTextExpr("skillName"))},
          ${sqlNonEmptyText(skillDataTextExpr("skill"))},
          ${sqlNonEmptyText(skillDataTextExpr("name"))},
          ${sqlNonEmptyText("e.summary")}
        ) AS name,
        COALESCE(${sqlNonEmptyText("s.harness")}, 'unknown') AS harness,
        ${sqlNonEmptyText(skillDataTextExpr("description"))} AS description,
        COALESCE(
          ${sqlNonEmptyText(skillDataTextExpr("installPath"))},
          ${sqlNonEmptyText(skillDataTextExpr("path"))}
        ) AS install_path,
        e.created_at AS created_at,
        ${canonicalRankingKeySql("e.created_at")} AS canonical_created_at
      FROM events e
      LEFT JOIN sessions s ON s.id = e.session_id
      WHERE e.tool_name = 'Skill'
    )
    WHERE name IS NOT NULL
  )
  GROUP BY harness, name
  ORDER BY last_used_sort DESC, name ASC
`;
