-- ISS-14597: the claim extractor now keeps every page of a session's claims,
-- where it used to stop at 100 pages and drop the rest. A session stored before
-- this change whose claims hit that ceiling kept only its first 100 pages, and
-- nothing re-extracts a session whose transcript does not change. Each session
-- whose coverage counts any dropped claim is parked for the boot rebuild once,
-- at revision 0 (`DATA_REVISION_MAINTENANCE_STALE`), so its claims are
-- extracted again and re-sent. That count also includes a claim too large for
-- any page, which is still dropped, so such a session costs one rebuild that
-- extracts the same claims. A coverage this build cannot read parks nothing.
UPDATE sessions
   SET data_revision = 0
 WHERE id IN (
   SELECT session_id
     FROM session_operation_claims
    WHERE CASE
            WHEN json_valid(coverage) THEN
              CASE
                WHEN json_type(coverage, '$.claimsDroppedByCap') = 'integer'
                  THEN json_extract(coverage, '$.claimsDroppedByCap')
              END
          END > 0
 );
