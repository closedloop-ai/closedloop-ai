-- AlterEnum
ALTER TYPE "ArtifactType" ADD VALUE 'STORYBOOK_STORY';

-- CreateTable
CREATE TABLE "storybook_story_detail" (
    "artifact_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "story_id" VARCHAR(255) NOT NULL,
    "branch_name" TEXT,
    "deployment_url" TEXT,
    "locator_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "storybook_story_detail_pkey" PRIMARY KEY ("artifact_id")
);

-- CreateIndex
-- index-lock-ok(storybook_story_detail): table is created empty in this same migration so its identity unique builds against zero rows with no concurrent writer; it is the story-artifact create's conflict target and must exist before the first write, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
CREATE UNIQUE INDEX IF NOT EXISTS "storybook_story_detail_organization_id_story_id_locator_key_key" ON "storybook_story_detail"("organization_id", "story_id", "locator_key");

-- AddForeignKey
ALTER TABLE "storybook_story_detail" ADD CONSTRAINT "storybook_story_detail_artifact_id_fkey" FOREIGN KEY ("artifact_id") REFERENCES "artifacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

