-- ISS-14019: drop the Engineer-era per-user compute preference. ISS-12435
-- (b87ee2e538) emptied both columns and marked them and the
-- UserPreferredComputeTarget relation @ignore, so no shipped bundle selects or
-- writes them. The foreign key is the one 20260326000000 created; no index was
-- ever built over either column. The enum's only use is the mode column.
SET lock_timeout = '5s';

ALTER TABLE "users" DROP CONSTRAINT "users_preferred_compute_target_id_fkey";

ALTER TABLE "users" DROP COLUMN "preferred_compute_mode",
DROP COLUMN "preferred_compute_target_id";

DROP TYPE "PreferredComputeMode";

RESET lock_timeout;
