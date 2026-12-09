-- CreateTable
CREATE TABLE "allocation_refresh_cursors" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "session_cursor" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "allocation_refresh_cursors_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "allocation_refresh_cursors" ADD CONSTRAINT "allocation_refresh_cursors_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
