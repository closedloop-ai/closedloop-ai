-- ISS-13473 (PLN-2246 T-4.2, second step): drop the compute_targets columns the
-- Desktop command pipeline fed. 20261106120000 marked them @ignore, so no
-- shipped bundle selects or writes them; that release is in production before
-- this one. Dropping the columns also drops compute_targets_queued_depth_idx and
-- compute_targets_queued_depth_sweep_idx, the only indexes over them.
SET lock_timeout = '5s';

ALTER TABLE "compute_targets" DROP COLUMN "command_drain_lease_until",
DROP COLUMN "presence_at",
DROP COLUMN "queued_command_count",
DROP COLUMN "queued_depth_swept_at";

RESET lock_timeout;
