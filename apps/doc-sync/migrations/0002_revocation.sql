-- ISS-13468: the revokes of the last token lifetime, so a restarted service
-- still refuses a token one of them binds. One row per revoke target
-- (`RevokeTarget` from @repo/realtime-contract) at the latest time it was
-- revoked, epoch milliseconds on the service's clock. The service trims rows
-- older than REVOCATION_RETENTION_MS on every append and reads the rest at
-- boot (src/storage/revocation-log.ts).
CREATE TABLE revocation (
  target jsonb PRIMARY KEY,
  at_ms bigint NOT NULL
);
