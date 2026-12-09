-- ISS-14508: the claim extractor now keeps a session's claims for every sync
-- page, where it used to keep one page and drop the rest. A session stored
-- before this change whose claims hit that cap kept its earliest writes only,
-- and nothing re-extracts a session whose transcript does not change. Each such
-- session is parked for the boot rebuild once, at revision 0
-- (`DATA_REVISION_MAINTENANCE_STALE`), so its claims are extracted again and
-- re-sent. A coverage this build cannot read parks nothing.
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
