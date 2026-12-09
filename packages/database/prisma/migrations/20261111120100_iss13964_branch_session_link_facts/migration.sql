-- ISS-13964 (PLN-2267 P2, operator ruling R6): the writers of
-- `branch_detail.has_wrote_session` and `branch_detail.session_count`.
-- Hand-written: Prisma cannot express a function or a trigger, so
-- `prisma migrate dev --create-only` produces an empty body. The columns are
-- added by 20261111120000 and backfilled by 20261111120200.
--
-- THE RULE is the live read SQL in `apps/api/app/branches/branch-contribution-sql.ts`,
-- rendered with its bound constants:
--   has_wrote_session  `branchProductWroteExistsSql`
--   session_count      `branchLinkedSessionCountSql`, one per logical session
--                      (COUNT DISTINCT COALESCE(canonical_copy_id, source_id))
-- `apps/api/__tests__/integration/branch-session-link-facts-trigger.integration.test.ts`
-- holds both columns to that live SQL after every writer kind.
--
-- TRIGGERS, row-level, the only trigger exception R6 grants:
--   * `artifact_links`: a cascade from `artifacts` deletes links row by row,
--     so it fires this trigger too. Only a link the rule reads, and an UPDATE
--     of a field the rule reads, refreshes its Branch.
--   * `session_detail`: the ISS-12817 triggers write `canonical_copy_id`, and
--     its foreign key's ON DELETE SET NULL is an UPDATE of it, so a copy
--     collapse and a copy deletion both arrive here.
-- A target with no `branch_detail` row (not a Branch) matches nothing.
--
-- CONCURRENCY. Link writers serialize per session (`advisory-locks.ts`), not
-- per Branch, so two sessions can remove their last Wrote links to one Branch
-- at once. The refresh therefore locks the Branch rows first, in `artifact_id`
-- order, and recomputes in a SEPARATE statement: under READ COMMITTED that
-- statement takes its snapshot after the lock is granted, so the transaction
-- that waited sees the other's committed change.
-- That order holds for one refresh call only. A row trigger refreshes once
-- per row, so a statement that writes several links (a multi-row DELETE or
-- UPDATE, or a cascade from `artifacts`) locks their Branches in
-- row-processing order, and every Branch lock is held to COMMIT. Such a
-- statement, like a transaction that locks Branches over several statements,
-- can deadlock with another link writer, and Postgres aborts one of them
-- (40P01). `persistSessionBranchLinkBatch` and the retry drain's push stamp
-- therefore take the session advisory lock first, as every link writer does,
-- and the batch then takes its Branch locks in this order before its push
-- UPDATE.
--
-- The session trigger finds a session's Branches through its links, and a
-- link another transaction has not committed is invisible to it. It
-- therefore first takes the session advisory lock every link writer holds
-- (the key `acquireSessionArtifactLinksAdvisoryLock` builds), so a link write
-- and a `session_detail` change of one session serialize and the later one
-- reads the earlier one's links. It takes that lock after its
-- `session_detail` row and before any Branch, the order session ingest
-- already writes them in.
--
-- ONE SHORT TRANSACTION (`prisma migrate deploy` adds none,
-- 20261105052200_iss13638_branch_list_projections). CREATE TRIGGER takes
-- SHARE ROW EXCLUSIVE on `artifact_links` and `session_detail` and holds it to
-- COMMIT, so this file creates functions and triggers only; lock_timeout
-- bounds the wait for those locks behind a long transaction, and a timeout
-- rolls the whole file back for the deploy's retry. Every link or session
-- write that commits after this file fires the triggers.
--
-- ROLLBACK: a forward migration drops the two triggers and then the
-- functions. Nothing reads the columns before PLN-2267 P7.
BEGIN;
SET LOCAL lock_timeout = '5s';

-- plpgsql rather than sql: a sql function is inlined into the refresh's
-- UPDATE and re-planned on every trigger call, while a plpgsql body keeps its
-- plan for the session. Measured on PLN-2267's perf fixture shape (16 links a
-- Branch): a 20-link batch upsert took a median 68 ms inlined and 19 to 25 ms
-- here, against 2 ms with no trigger.
CREATE FUNCTION "branch_session_link_facts"(p_branch_id UUID)
RETURNS TABLE ("has_wrote_session" BOOLEAN, "session_count" INTEGER)
LANGUAGE plpgsql
STABLE
AS $$
BEGIN
  RETURN QUERY SELECT
    EXISTS (
      SELECT 1
      FROM artifact_links al
      INNER JOIN artifacts session_artifact
        ON session_artifact.id = al.source_id
      INNER JOIN session_detail sd
        ON sd.artifact_id = session_artifact.id
      WHERE al.organization_id = a.organization_id
        AND al.target_id = a.id
        AND al.link_type = 'RELATES_TO'::"LinkType"
        AND session_artifact.organization_id = a.organization_id
        AND session_artifact.type = 'SESSION'::"ArtifactType"
        AND (
          al.metadata ->> 'linkKind' IN ('session_pr', 'session_branch')
          OR al.metadata -> 'linkKinds' @> '["session_pr_set"]'::jsonb
        )
        AND al.branch_participation = 'wrote'
    ),
    (
      SELECT COUNT(DISTINCT COALESCE(sd.canonical_copy_id, al.source_id))::int
      FROM artifact_links al
      INNER JOIN artifacts session_artifact
        ON session_artifact.id = al.source_id
      INNER JOIN session_detail sd
        ON sd.artifact_id = session_artifact.id
      WHERE al.organization_id = a.organization_id
        AND al.target_id = a.id
        AND al.link_type = 'RELATES_TO'::"LinkType"
        AND session_artifact.organization_id = a.organization_id
        AND session_artifact.type = 'SESSION'::"ArtifactType"
        AND (
          al.metadata ->> 'linkKind' IN ('session_pr', 'session_branch')
          OR al.metadata -> 'linkKinds' @> '["session_pr_set"]'::jsonb
        )
        AND (
          al.branch_participation = 'wrote'
          OR (
            al.branch_participation IS NULL
            AND NOT (
              COALESCE(al.metadata ->> 'branchParticipation' = 'reviewed', FALSE)
              OR (
                NOT COALESCE(al.metadata ->> 'branchParticipation' IN ('wrote', 'reviewed'), FALSE)
                AND NOT COALESCE(
                  jsonb_typeof(al.metadata -> 'relationTypes') = 'array'
                  AND (al.metadata -> 'relationTypes') ? 'CREATED',
                  FALSE
                )
                AND COALESCE(
                  jsonb_typeof(al.metadata -> 'relationTypes') = 'array'
                  AND (al.metadata -> 'relationTypes') ? 'REVIEWED',
                  FALSE
                )
              )
              OR (
                NOT COALESCE(al.metadata ->> 'branchParticipation' IN ('wrote', 'reviewed'), FALSE)
                AND NOT COALESCE(
                  jsonb_typeof(al.metadata -> 'relationTypes') = 'array'
                  AND (al.metadata -> 'relationTypes') ? 'CREATED',
                  FALSE
                )
                AND NOT COALESCE(
                  jsonb_typeof(al.metadata -> 'relationTypes') = 'array'
                  AND (al.metadata -> 'relationTypes') ? 'REVIEWED',
                  FALSE
                )
                AND NOT COALESCE(al.metadata ->> 'relation' IN ('created', 'output'), FALSE)
                AND (
                  COALESCE(al.metadata ->> 'relation' = 'reviewed', FALSE)
                  OR COALESCE(al.metadata ->> 'method' = 'pr_review_feedback_command', FALSE)
                  OR EXISTS (
                    SELECT 1
                    FROM jsonb_array_elements(
                      CASE
                        WHEN jsonb_typeof(al.metadata -> 'branchLifecycleEvents') = 'array'
                          THEN al.metadata -> 'branchLifecycleEvents'
                        ELSE '[]'::jsonb
                      END
                    ) AS event
                    WHERE event ->> 'kind' = 'review_feedback'
                  )
                )
              )
            )
          )
        )
    )
  FROM artifacts a
  WHERE a.id = p_branch_id;
END;
$$;

CREATE FUNCTION "branch_session_link_facts_refresh"(p_branch_ids UUID[])
RETURNS VOID
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM 1
    FROM "branch_detail" AS bd
   WHERE bd."artifact_id" = ANY (p_branch_ids)
   ORDER BY bd."artifact_id"
     FOR NO KEY UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;
  UPDATE "branch_detail" AS bd
     SET "has_wrote_session" = facts."has_wrote_session",
         "session_count" = facts."session_count"
    FROM (SELECT DISTINCT unnest(p_branch_ids) AS "artifact_id") AS ids
   CROSS JOIN LATERAL branch_session_link_facts(ids."artifact_id") AS facts
   WHERE bd."artifact_id" = ids."artifact_id"
     AND (bd."has_wrote_session", bd."session_count")
         IS DISTINCT FROM (facts."has_wrote_session", facts."session_count");
END;
$$;

-- Whether `branch_session_link_facts` reads `p_link` at all: its link type and
-- link kind predicates. No other link can change either column.
CREATE FUNCTION "branch_session_link_facts_reads"(p_link "artifact_links")
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
  SELECT p_link."link_type" = 'RELATES_TO'::"LinkType"
     AND (
       p_link."metadata" ->> 'linkKind' IN ('session_pr', 'session_branch')
       OR p_link."metadata" -> 'linkKinds' @> '["session_pr_set"]'::jsonb
     )
$$;

-- Every field of a link that `branch_session_link_facts` reads, so an UPDATE
-- that leaves them all equal (an `observedAt` refresh) skips the refresh.
CREATE FUNCTION "branch_session_link_facts_inputs"(p_link "artifact_links")
RETURNS JSONB
LANGUAGE sql
STABLE
AS $$
  SELECT jsonb_build_array(
    p_link."source_id",
    p_link."target_id",
    p_link."link_type",
    p_link."branch_participation",
    p_link."organization_id",
    p_link."metadata" -> 'linkKind',
    p_link."metadata" -> 'linkKinds',
    p_link."metadata" -> 'branchParticipation',
    p_link."metadata" -> 'relationTypes',
    p_link."metadata" -> 'relation',
    p_link."metadata" -> 'method',
    p_link."metadata" -> 'branchLifecycleEvents'
  )
$$;

CREATE FUNCTION "branch_session_link_facts_link_trg"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  branch_ids UUID[] := ARRAY[]::UUID[];
BEGIN
  IF TG_OP = 'UPDATE'
     AND branch_session_link_facts_inputs(OLD)
         = branch_session_link_facts_inputs(NEW) THEN
    RETURN NULL;
  END IF;
  IF TG_OP IN ('UPDATE', 'DELETE') AND branch_session_link_facts_reads(OLD) THEN
    branch_ids := branch_ids || OLD."target_id";
  END IF;
  IF TG_OP IN ('UPDATE', 'INSERT') AND branch_session_link_facts_reads(NEW) THEN
    branch_ids := branch_ids || NEW."target_id";
  END IF;
  IF cardinality(branch_ids) > 0 THEN
    PERFORM branch_session_link_facts_refresh(branch_ids);
  END IF;
  RETURN NULL;
END;
$$;

CREATE FUNCTION "branch_session_link_facts_session_trg"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  session_row "session_detail";
BEGIN
  IF TG_OP = 'DELETE' THEN
    session_row := OLD;
  ELSIF TG_OP = 'INSERT'
     OR OLD."canonical_copy_id" IS DISTINCT FROM NEW."canonical_copy_id" THEN
    session_row := NEW;
  ELSE
    RETURN NULL;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(
    'iss-6980:session-artifact-links:' || session_row."organization_id"::text
      || ':' || session_row."artifact_id"::text,
    0
  ));
  PERFORM branch_session_link_facts_refresh(ARRAY(
    SELECT link."target_id"
      FROM "artifact_links" AS link
     WHERE link."source_id" = session_row."artifact_id"
       AND branch_session_link_facts_reads(link)
  ));
  RETURN NULL;
END;
$$;

CREATE TRIGGER "branch_session_link_facts_artifact_links"
AFTER INSERT OR DELETE OR UPDATE OF
  "source_id", "target_id", "link_type", "metadata", "branch_participation",
  "organization_id"
ON "artifact_links"
FOR EACH ROW
EXECUTE FUNCTION "branch_session_link_facts_link_trg"();

CREATE TRIGGER "branch_session_link_facts_session_detail"
AFTER INSERT OR DELETE OR UPDATE OF "canonical_copy_id"
ON "session_detail"
FOR EACH ROW
EXECUTE FUNCTION "branch_session_link_facts_session_trg"();

COMMIT;
