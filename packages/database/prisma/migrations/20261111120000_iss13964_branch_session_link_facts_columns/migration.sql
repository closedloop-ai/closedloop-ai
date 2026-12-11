-- AlterTable
ALTER TABLE "branch_detail" ADD COLUMN     "has_wrote_session" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "session_count" INTEGER NOT NULL DEFAULT 0;
