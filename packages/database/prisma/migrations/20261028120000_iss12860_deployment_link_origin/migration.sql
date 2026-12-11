-- ISS-12860: mark existing branch -> deployment links as owned by the
-- deployment_status webhook writer (`metadata.origin = 'github_deployment'`),
-- which re-creates them on every event, so the shared table withholds Unlink.
--
-- HAND-WRITTEN ON PURPOSE (packages/database/AGENTS.md): a jsonb data update,
-- which Prisma cannot express. No schema change.
--
-- The writer links exactly `deployment_detail.branch_artifact_id` ->
-- `deployment_detail.artifact_id`, so the join below identifies its rows and
-- no other writer's. Document -> branch rows are not touched.
--
-- IDEMPOTENT: a row that already carries any `origin` is skipped, so a re-run
-- updates nothing.

UPDATE artifact_links AS l
SET metadata = COALESCE(l.metadata, '{}'::jsonb) || jsonb_build_object('origin', 'github_deployment')
FROM deployment_detail AS d
WHERE l.link_type = 'PRODUCES'
  AND l.target_id = d.artifact_id
  AND l.source_id = d.branch_artifact_id
  AND (l.metadata IS NULL OR NOT (l.metadata ? 'origin'));
