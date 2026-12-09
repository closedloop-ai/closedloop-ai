-- ISS-12817 (PLN-2251 M1): `session_detail.canonical_copy_id`, the logical
-- session a record is a copy of. NULL on every existing row until the triggers
-- (20261103180100) and the backfill (20261103180200) write it. The same change
-- ships the readers (PLN-2251 M2 to M6): every Sessions surface keeps only
-- `canonical_copy_id IS NULL`, so until the backfill runs each copy still
-- reads as its own session, as before this change. The partial index is built
-- CONCURRENTLY on its own in 20261103180050.
--
-- The self-reference is ON DELETE SET NULL: deleting a canonical copy clears
-- the pointer on its copies, and the AFTER DELETE trigger then names the new
-- canonical copy of the group.
--
-- The foreign key is added NOT VALID and validated in 20261103180300, the
-- 20261030130000 shape: a validated ADD scans the whole table under SHARE ROW
-- EXCLUSIVE, blocking desktop sync writes for the scan. NOT VALID still checks
-- every new write. `SET lock_timeout` keeps an ALTER from queueing behind a
-- long transaction and blocking every session write behind it; a timeout fails
-- the deploy, and the retry converges, since every statement is safe to re-run.
SET lock_timeout = '5s';

-- AlterTable
ALTER TABLE "session_detail" ADD COLUMN IF NOT EXISTS "canonical_copy_id" UUID;

ALTER TABLE "session_detail" DROP CONSTRAINT IF EXISTS "session_detail_canonical_copy_id_fkey";

-- AddForeignKey
ALTER TABLE "session_detail" ADD CONSTRAINT "session_detail_canonical_copy_id_fkey" FOREIGN KEY ("canonical_copy_id") REFERENCES "session_detail"("artifact_id") ON DELETE SET NULL ON UPDATE CASCADE NOT VALID;

RESET lock_timeout;
