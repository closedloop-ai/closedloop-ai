SET lock_timeout = '5s';

ALTER TABLE "allocation_refresh_cursors" DROP CONSTRAINT "allocation_refresh_cursors_organization_id_fkey";

DROP TABLE "allocation_refresh_cursors";
