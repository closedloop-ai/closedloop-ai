-- ISS-14550 AC-3: drop the table the retired allocation disagreement sweep
-- rotated over. Ships only once production runs the change that deleted the
-- sweep (b8bc3e87c757, #10142): until then the deployed cron still reads and
-- writes it.
SET lock_timeout = '5s';

-- DropForeignKey
ALTER TABLE "allocation_sweep_cursors" DROP CONSTRAINT "allocation_sweep_cursors_organization_id_fkey";

-- DropTable
DROP TABLE "allocation_sweep_cursors";
