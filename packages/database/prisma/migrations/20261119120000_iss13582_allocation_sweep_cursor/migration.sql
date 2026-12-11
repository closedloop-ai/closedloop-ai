-- ISS-13582: one row per organization the disagreement sweep has served, so
-- AC-3's bound is counted in runs rather than in the row backlog ahead of an
-- organization.
--
-- Shaped on 20261103160000_iss13524_allocation_refresh_cursor, which is the
-- same rotation for the refresh lane. `last_swept_at` carries no default: a row
-- exists only because a run stamped it, and a sentinel would claim a sweep that
-- never happened.

-- CreateTable
CREATE TABLE "allocation_sweep_cursors" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "last_swept_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "allocation_sweep_cursors_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "allocation_sweep_cursors" ADD CONSTRAINT "allocation_sweep_cursors_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
