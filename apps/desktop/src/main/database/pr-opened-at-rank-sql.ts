import {
  allOrNothingCanonicalSortSql,
  canonicalRankingKeySql,
} from "./session-timestamp-form.js";

export const CANONICAL_PR_OPENED_AT_SQL = `(
          SELECT MIN(ranked_opened_at)
          FROM (
            SELECT ${allOrNothingCanonicalSortSql("canonical_opened_at", "raw_opened_at", "")} AS ranked_opened_at
            FROM (
              SELECT
                raw_opened_at,
                ${canonicalRankingKeySql("raw_opened_at")} AS canonical_opened_at
              FROM (
                SELECT NULLIF(TRIM(pr.opened_at), '') AS raw_opened_at
                FROM pull_requests pr
                WHERE pr.repo_full_name = a.repo_full_name
                  AND pr.pr_number = a.pr_number
              )
            )
          )
        )`;
