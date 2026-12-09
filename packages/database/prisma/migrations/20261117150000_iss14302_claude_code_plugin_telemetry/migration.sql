-- ISS-14302: carry the harness's plugin identity and the desktop's
-- harness-vs-transcript attribution verdict to the cloud.
--
--   * claude_code_plugin_telemetry   -> one row per distinct (plugin name,
--     version, marketplace) the harness's own plugin events reported for a
--     session, keyed by the desktop's natural key `plugin_key`.
--   * claude_code_component_telemetry gains `marketplace_name` (already part of
--     the harness attribution tuple) and the two transcript-attribution
--     verdicts. All nullable with no default: NULL is "unknown", never a value.
--   * plugins_recorded / plugins_truncated default FALSE so a row a pre-ISS-14302
--     build wrote reads as never-recorded rather than as a measured empty set.
--
-- Purely additive.

-- AlterTable
ALTER TABLE "claude_code_session_telemetry" ADD COLUMN     "plugins_recorded" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "plugins_truncated" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "claude_code_component_telemetry" ADD COLUMN     "agent_transcript_attribution" TEXT,
ADD COLUMN     "marketplace_name" TEXT,
ADD COLUMN     "skill_transcript_attribution" TEXT;

-- CreateTable
CREATE TABLE "claude_code_plugin_telemetry" (
    "id" UUID NOT NULL,
    "artifact_id" UUID NOT NULL,
    "plugin_key" TEXT NOT NULL,
    "plugin_name" TEXT,
    "plugin_version" TEXT,
    "marketplace_name" TEXT,
    "last_synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "claude_code_plugin_telemetry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
-- index-lock-ok(claude_code_plugin_telemetry): table is created empty in this same migration so its identity unique builds against zero rows with no concurrent writer; it is the ingest upsert's ON CONFLICT target and must exist before the first write, it also serves the artifact_id cascade lookup as its leading column, and CONCURRENTLY cannot be mixed with the table-creation DDL Prisma wraps in one transaction
CREATE UNIQUE INDEX IF NOT EXISTS "claude_code_plugin_telemetry_artifact_key" ON "claude_code_plugin_telemetry"("artifact_id", "plugin_key");

-- AddForeignKey
ALTER TABLE "claude_code_plugin_telemetry" ADD CONSTRAINT "claude_code_plugin_telemetry_artifact_id_fkey" FOREIGN KEY ("artifact_id") REFERENCES "session_detail"("artifact_id") ON DELETE CASCADE ON UPDATE CASCADE;
