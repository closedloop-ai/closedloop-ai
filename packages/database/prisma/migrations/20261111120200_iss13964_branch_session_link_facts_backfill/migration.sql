-- ISS-13964 (PLN-2267 P2): the backfill of `branch_detail.has_wrote_session`
-- and `branch_detail.session_count`, after 20261111120100 installed the
-- triggers that keep them current. Hand-written data migration.
--
-- PAGED, one transaction per 1000 Branches in `artifact_id` order, so link
-- and session writes wait only on the Branch rows of the page in flight,
-- never on a table lock held for the whole backfill. A top-level DO block may
-- COMMIT only outside a transaction block: `prisma migrate deploy` opens
-- none, and this file must stay this one statement.
--
-- Each page reads, without locking, which Branches' stored values differ
-- from the rule, and refreshes those through
-- `branch_session_link_facts_refresh`, the refresh the triggers run: it locks
-- them and recomputes in a later snapshot, so a page and a concurrent trigger
-- refresh serialize on the Branch row and the later one writes from the
-- other's committed links. A Branch the read finds correct needs no write,
-- since every link or session change committed after 20261111120100 refreshes
-- its Branches by trigger. A retry after a failure rewrites only Branches that
-- are still wrong.
DO $$
DECLARE
  page_after UUID := '00000000-0000-0000-0000-000000000000';
  page_end UUID;
  stale UUID[];
BEGIN
  LOOP
    SELECT (array_agg(page."artifact_id" ORDER BY page."artifact_id" DESC))[1],
           array_agg(page."artifact_id" ORDER BY page."artifact_id") FILTER (
             WHERE (page."has_wrote_session", page."session_count")
                   IS DISTINCT FROM (facts."has_wrote_session", facts."session_count")
           )
      INTO page_end, stale
      FROM (
        SELECT bd."artifact_id", bd."has_wrote_session", bd."session_count"
          FROM "branch_detail" AS bd
         WHERE bd."artifact_id" > page_after
         ORDER BY bd."artifact_id"
         LIMIT 1000
      ) AS page
     CROSS JOIN LATERAL branch_session_link_facts(page."artifact_id") AS facts;
    EXIT WHEN page_end IS NULL;
    IF stale IS NOT NULL THEN
      PERFORM branch_session_link_facts_refresh(stale);
    END IF;
    COMMIT;
    page_after := page_end;
  END LOOP;
END;
$$;
