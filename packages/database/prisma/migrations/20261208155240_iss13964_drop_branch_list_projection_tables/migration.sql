BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TABLE "branch_list_projection_invalidations";
DROP TABLE "branch_list_projections";
COMMIT;
