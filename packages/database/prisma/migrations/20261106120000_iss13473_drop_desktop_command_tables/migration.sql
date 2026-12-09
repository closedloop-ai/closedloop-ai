-- ISS-13473 (PLN-2246 T-4.2): drop the Desktop command pipeline's tables.
-- ISS-13473 removed every reader and writer, and this migration ships only once
-- production runs that code (e039aaedfe). The rows are queue state and
-- change-tracking only. Postgres enforces the cascades from compute_targets,
-- organizations and github_installation_repositories, so no client relation
-- walk reaches these tables either.
--
-- The four compute_targets columns these tables fed are marked @ignore in this
-- release instead of dropped: the serving bundle's client still selects them
-- on every unnarrowed compute_targets read and write, so they drop in the
-- release after this one.
--
-- Hand-written part: Prisma does not model functions or triggers, so the
-- 20260901120000_iss8674_queued_command_count trigger pair and its functions
-- are dropped here.
SET lock_timeout = '5s';

DROP TRIGGER "desktop_commands_queued_count_sync" ON "desktop_commands";

DROP TRIGGER "desktop_commands_queued_count_truncate" ON "desktop_commands";

DROP FUNCTION "sync_compute_target_queued_command_count"();

DROP FUNCTION "reset_compute_target_queued_command_counts"();

-- DropForeignKey
ALTER TABLE "desktop_command_events" DROP CONSTRAINT "desktop_command_events_command_id_fkey";

-- DropForeignKey
ALTER TABLE "desktop_commands" DROP CONSTRAINT "desktop_commands_compute_target_id_fkey";

-- DropForeignKey
ALTER TABLE "github_dirty_scope_nudges" DROP CONSTRAINT "github_dirty_scope_nudges_compute_target_id_fkey";

-- DropForeignKey
ALTER TABLE "github_dirty_scope_nudges" DROP CONSTRAINT "github_dirty_scope_nudges_github_installation_repository_i_fkey";

-- DropForeignKey
ALTER TABLE "github_dirty_scope_nudges" DROP CONSTRAINT "github_dirty_scope_nudges_organization_id_fkey";

-- DropForeignKey
ALTER TABLE "loop_execution_credential_consumptions" DROP CONSTRAINT "loop_execution_credential_consumptions_command_id_fkey";

-- DropForeignKey
ALTER TABLE "loop_execution_credential_consumptions" DROP CONSTRAINT "loop_execution_credential_consumptions_compute_target_id_fkey";

-- DropForeignKey
ALTER TABLE "loop_execution_credential_consumptions" DROP CONSTRAINT "loop_execution_credential_consumptions_loop_id_fkey";

-- destructive-migration-ok(table:desktop_command_events): ISS-13473 removed every reader and writer; no code at e039aaedfe queries it.
DROP TABLE "desktop_command_events";

-- destructive-migration-ok(table:desktop_commands): ISS-13473 removed every reader and writer; no code at e039aaedfe queries it.
DROP TABLE "desktop_commands";

-- destructive-migration-ok(table:github_dirty_scope_nudges): ISS-13473 removed every reader and writer; no code at e039aaedfe queries it.
DROP TABLE "github_dirty_scope_nudges";

-- destructive-migration-ok(table:loop_execution_credential_consumptions): retired with Loops (ISS-12435); no code at e039aaedfe queries it.
DROP TABLE "loop_execution_credential_consumptions";

RESET lock_timeout;
