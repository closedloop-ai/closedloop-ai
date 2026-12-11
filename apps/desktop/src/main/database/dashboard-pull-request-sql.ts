export type SqlitePullRequestRow = {
  artifact_id: string;
  session_id: string | null;
  session_name: string | null;
  pr_url: string | null;
  pr_number: bigint | null;
  repo_full_name: string | null;
  branch_name: string | null;
  title: string | null;
  harness: string | null;
  observed_at: string | null;
};

export function buildDashboardPullRequestSql(
  deliveryPopulationClause: string
): string {
  return `
    SELECT
      ranked.artifact_id    AS artifact_id,
      ranked.session_id     AS session_id,
      ranked.session_name   AS session_name,
      ranked.pr_url         AS pr_url,
      ranked.pr_number      AS pr_number,
      ranked.repo_full_name AS repo_full_name,
      -- Branch is sourced from the AUTHORITATIVE pull_requests row of the
      -- winning link's session: the head ref for a PR that session created,
      -- or null for a merely-referenced PR, and the head GitHub confirmed once
      -- the cloud reports one (ISS-12344). That column is import-authoritative
      -- and is deleted+re-derived per session on a DATA_REVISION rebuild, so it
      -- self-corrects on upgrade. The COALESCE-accumulated artifacts.branch_name
      -- can retain a stale pre-fix value a re-derive won't clear, so it is used
      -- ONLY as a fallback when no import row exists (e.g. a PR discovered purely
      -- by branch enrichment, which writes the real head to the artifact alone).
      CASE
        WHEN pr.session_id IS NOT NULL THEN pr.branch_name
        ELSE ranked.artifact_branch_name
      END                   AS branch_name,
      ranked.title          AS title,
      ranked.harness        AS harness,
      ranked.observed_at    AS observed_at
    FROM (
      SELECT
        a.id              AS artifact_id,
        sal.session_id    AS session_id,
        s.name            AS session_name,
        a.url             AS pr_url,
        a.pr_number       AS pr_number,
        a.repo_full_name  AS repo_full_name,
        a.branch_name     AS artifact_branch_name,
        a.title           AS title,
        a.harness         AS harness,
        a.observed_at     AS observed_at,
        ROW_NUMBER() OVER (
          PARTITION BY a.id
          ORDER BY
            CASE WHEN sal.relation = 'created' THEN 0 ELSE 1 END,
            CASE WHEN sal.is_primary THEN 0 ELSE 1 END,
            sal.created_at ASC
        ) AS rn
      FROM artifacts a
      JOIN session_artifact_links sal ON sal.artifact_id = a.id
      JOIN sessions s ON s.id = sal.session_id
      WHERE a.kind = 'pull_request'
        AND a.pr_number IS NOT NULL
        -- ISS-6451: the empty-string case is excluded HERE, not only in the JS
        -- fold, so the page the window returns is the page the caller keeps —
        -- a row the fold drops would otherwise consume one of its LIMIT slots.
        AND a.repo_full_name IS NOT NULL
        AND a.repo_full_name <> ''
        -- ISS-5764: a PR the corpus only ever NAMED in prose is not one of
        -- its pull requests. Same population gate the delivery KPIs use.
        AND ${deliveryPopulationClause}
    ) ranked
    LEFT JOIN (
      -- One import row per (session, repo, number) — the newest observed, id as
      -- the tiebreak. Without this the join is 1:N (see the docstring) and the
      -- fan-out both duplicates the artifact and breaks the page window.
      --
      -- This ranks all of pull_requests rather than seeking idx_pr_session per
      -- outer row, which is the deliberate side of the trade: it is ONE pass over
      -- a table with at most one row per (session, PR url), against O(rows
      -- surviving the gate) correlated seeks — and the outer ROW_NUMBER() over
      -- artifacts JOIN links already materializes and sorts the strictly larger
      -- set, so this does not change the query's shape. Revisit with a measured
      -- plan, not by assumption, if pull_requests ever outgrows that.
      SELECT
        session_id,
        repo_full_name,
        pr_number,
        branch_name,
        ROW_NUMBER() OVER (
          PARTITION BY session_id, repo_full_name, pr_number
          ORDER BY unixepoch(observed_at, 'subsec') DESC NULLS LAST, id ASC
        ) AS prn
      FROM pull_requests
    ) pr
      ON pr.session_id = ranked.session_id
      AND pr.repo_full_name = ranked.repo_full_name
      AND pr.pr_number = ranked.pr_number
      AND pr.prn = 1
    WHERE ranked.rn = 1
    ORDER BY unixepoch(ranked.observed_at, 'subsec') DESC NULLS LAST,
             ranked.artifact_id ASC
    LIMIT $1 OFFSET $2
  `;
}
