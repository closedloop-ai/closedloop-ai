
\set ON_ERROR_STOP on

CREATE OR REPLACE FUNCTION pg_temp.fea2854_dep_count(aid uuid) RETURNS bigint AS $fn$
DECLARE r record; total bigint := 0; c bigint;
BEGIN
  FOR r IN
    SELECT con.conrelid::regclass::text AS tbl, att.attname AS col
    FROM pg_constraint con
    JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = con.conkey[1]
    WHERE con.contype = 'f'
      AND con.confrelid = 'artifacts'::regclass
      AND array_length(con.conkey, 1) = 1
  LOOP
    IF r.tbl = 'artifact_links' THEN CONTINUE; END IF;                       -- repointed, not counted
    IF r.tbl = 'branch_detail' AND r.col = 'artifact_id' THEN CONTINUE; END IF; -- the row itself
    EXECUTE format('SELECT count(*) FROM %s WHERE %I = $1', r.tbl, r.col) INTO c USING aid;
    total := total + c;
  END LOOP;
  -- branch grandchildren (FK to branch_detail.artifact_id, not to artifacts)
  total := total + (SELECT count(*) FROM branch_status_checks WHERE branch_artifact_id = aid);
  total := total + (SELECT count(*) FROM branch_file_changes WHERE branch_artifact_id = aid);
  total := total + (SELECT count(*) FROM github_comment_thread_projections WHERE branch_artifact_id = aid);
  RETURN total;
END $fn$ LANGUAGE plpgsql;

SELECT count(*) AS branch_rows_with_null_repository_id
FROM branch_detail WHERE repository_id IS NULL;

WITH keyed AS (
  SELECT
    bd.artifact_id,
    a.organization_id                                                AS org_id,
    lower(regexp_replace(btrim(gir.full_name), '\.git$', ''))        AS repo_full_name,
    bd.branch_name,
    bd.repository_id,
    a.created_at,
    (bd.deleted_at IS NOT NULL)                                      AS soft_deleted,
    (SELECT count(*) FROM branch_status_checks x WHERE x.branch_artifact_id = bd.artifact_id) AS status_checks,
    (SELECT count(*) FROM branch_file_changes  x WHERE x.branch_artifact_id = bd.artifact_id) AS file_changes,
    (SELECT count(*) FROM pull_request_detail  x WHERE x.branch_artifact_id = bd.artifact_id) AS pr_details,
    (SELECT count(*) FROM deployment_detail    x WHERE x.branch_artifact_id = bd.artifact_id) AS deployments,
    (SELECT count(*) FROM artifact_links       x WHERE x.source_id = bd.artifact_id OR x.target_id = bd.artifact_id) AS links,
    pg_temp.fea2854_dep_count(bd.artifact_id)                        AS dep_total_complete
  FROM branch_detail bd
  JOIN artifacts a ON a.id = bd.artifact_id
  JOIN github_installation_repositories gir ON gir.id = bd.repository_id
),
dups AS (
  SELECT org_id, repo_full_name, branch_name
  FROM keyed GROUP BY org_id, repo_full_name, branch_name HAVING count(*) > 1
)
SELECT k.repo_full_name, k.branch_name, k.artifact_id, k.repository_id, k.created_at,
       k.soft_deleted, k.status_checks, k.file_changes, k.pr_details, k.deployments,
       k.links, k.dep_total_complete
FROM keyed k JOIN dups d USING (org_id, repo_full_name, branch_name)
ORDER BY k.repo_full_name, k.branch_name, k.created_at, k.artifact_id;

WITH keyed AS (
  SELECT bd.artifact_id,
    a.organization_id AS org_id,
    lower(regexp_replace(btrim(gir.full_name), '\.git$', '')) AS repo_full_name,
    bd.branch_name, pg_temp.fea2854_dep_count(bd.artifact_id) AS dep
  FROM branch_detail bd
  JOIN artifacts a ON a.id = bd.artifact_id
  JOIN github_installation_repositories gir ON gir.id = bd.repository_id
),
dups AS (SELECT org_id,repo_full_name,branch_name FROM keyed GROUP BY 1,2,3 HAVING count(*)>1),
grp AS (
  SELECT k.org_id,k.repo_full_name,k.branch_name,
    count(*) FILTER (WHERE k.dep>0) AS rows_with_history
  FROM keyed k JOIN dups d USING(org_id,repo_full_name,branch_name)
  GROUP BY 1,2,3
)
SELECT 'CLASSIFICATION' AS section,
  count(*) AS total_groups,
  count(*) FILTER (WHERE rows_with_history<=1) AS auto_safe_groups,
  count(*) FILTER (WHERE rows_with_history>=2) AS author_merge_groups
FROM grp;
