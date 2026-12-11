-- ISS-13034 (PLN-2230 T-6.3): the second step of retiring
-- `session_detail.duration_end_at`. 20261103160000 stopped every writer and
-- marked the field `@ignore`, so no shipped bundle selects or writes it; that
-- release is in production. No index names the column.
SET lock_timeout = '5s';

ALTER TABLE "session_detail" DROP COLUMN "duration_end_at";

RESET lock_timeout;
