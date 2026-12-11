-- ISS-12817 (PLN-2251 M1): validate the foreign key 20261103180000 added
-- NOT VALID. VALIDATE CONSTRAINT scans under SHARE UPDATE EXCLUSIVE, so
-- session writes continue during the scan (the 20261030130300 shape). Safe to
-- re-run: validating a valid constraint is a no-op.
SET lock_timeout = '5s';

ALTER TABLE "session_detail" VALIDATE CONSTRAINT "session_detail_canonical_copy_id_fkey";

RESET lock_timeout;
