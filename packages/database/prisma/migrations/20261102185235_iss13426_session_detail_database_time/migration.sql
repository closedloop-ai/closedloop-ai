-- ISS-13426: `session_detail.updated_at` becomes DATABASE time, so the
-- allocation staleness predicate compares two values from ONE clock.
--
-- Entirely hand-written: there is no schema change here for Prisma to express,
-- only a trigger, which it cannot express at all. `prisma migrate dev
-- --create-only` against this schema produces an empty body.
--
-- WHY. `NEEDS_ALLOCATION_PREDICATE`
-- (`apps/api/app/agent-sessions/service/attribution/allocation-materialization.ts`)
-- decides staleness with `detail.updated_at > allocation.as_of`. Both columns
-- are `TIMESTAMP(3)` without time zone holding UTC, so the SQL types agree —
-- but the VALUES came from two clocks. `as_of` is `clock_timestamp() AT TIME
-- ZONE 'UTC'`, read by `session-allocation-projection.ts` before the kernel
-- reads its inputs. `updated_at` was whatever the API process that issued the
-- write believed the time to be. Skew in one direction cost a redundant
-- recompute; skew the other way — an app server behind the database — stamped a
-- write BELOW an `as_of` read earlier, so a row computed without that write read
-- FRESH and nothing selected it. Since ISS-13517 removed the request-path
-- recomputation, nothing corrected it either.
--
-- WHY A TRIGGER AND NOT PRISMA. Measured 2026-11-02 with `log_statement =
-- 'all'`: Prisma NAMES `updated_at` in its INSERT and binds a parameter for it,
-- and it does the same for `created_at` despite that column's `DEFAULT
-- CURRENT_TIMESTAMP` — so the default never fires on a Prisma write.
-- `@updatedAt` has no DDL footprint to redirect, and `@default(dbgenerated(…))`
-- helps only when the client omits the column, which Prisma does not do.
-- Overwriting the bound value in a BEFORE trigger is the only mechanism.
-- `@updatedAt` stays on the model: dropping it would make the column a required
-- create input across every caller. Prisma still binds a value; this discards
-- it. The other 79 `@updatedAt` columns are unchanged — ISS-13566 audits them.
--
-- THE NAME IS LOAD-BEARING. PostgreSQL fires BEFORE row triggers in NAME order,
-- and ISS-13034's `session_detail_list_columns_before_write` derives
-- `record_updated_at` from `updated_at`. `database_time` sorts before
-- `list_columns`, so that derivation reads the value this trigger has already
-- replaced. Renaming this trigger later so it sorts after would leave
-- `record_updated_at` carrying an app clock reading while `updated_at` carries
-- the database's.
--
-- SCOPE. `BEFORE INSERT OR UPDATE OF updated_at`, deliberately the same
-- coverage ISS-13034's row trigger has and no wider:
--   * A Prisma update always sets `updated_at` (`@updatedAt`), which is what the
--     ingest slice issues alongside a session's token events.
--   * The column list is what keeps ISS-13034's statement-level functions from
--     reaching it. Those write only the stored list columns and leave
--     `updated_at` alone, so an assignee rename does NOT advance this watermark.
--     Without the list it would, and every stored allocation of that owner's
--     sessions would be invalidated by a rename.
--
-- NO BACKFILL. Rows written before this migration keep an app-clocked
-- `updated_at`, which is exactly today's behaviour, and converge on their next
-- write. The fallback can never cover a hazardous row: the hazard REQUIRES a
-- write stamped below a later `as_of`, which the trigger prevents only for a
-- write that has COMMITTED. One still in flight is waited out by the share lock
-- `readDatabaseClock` takes on the session's row before reading the clock. Rewriting the column for every existing row would also push
-- every stored allocation past its `as_of` at once — a fleet-wide recompute on
-- the volume ISS-13461 saturated.
--
-- WHY THERE IS A BYPASS AT ALL. The Sessions list parity fixtures
-- (`apps/api/__tests__/support/agent-sessions/session-list-parity.test-helpers.ts`)
-- back-date `session_detail.updated_at` to build a known `updated` ordering,
-- which a column only the database can write cannot express. The bypass keeps
-- those fixtures constructible, through
-- `apps/api/__tests__/support/agent-sessions/session-detail-updated-at.test-helpers.ts`
-- and nothing else. It IS a hole in the invariant, since production code that
-- set this GUC would reintroduce exactly the skew ISS-13426 closes, so it is
-- deliberately narrow rather than absent. ISS-13572 gates it to test support.

-- WHAT IT DOES NOT COVER. An in-place mutation of an already-inserted token
-- event (`updateSourceIdentity`, `updateCostEvidence`, `updateAgentOwner`)
-- touches no `session_detail` row, so `updated_at` does not move at all. That
-- gap predates this migration, is recorded on ISS-13513, and ISS-13133's sweep
-- is its backstop.

CREATE OR REPLACE FUNCTION stamp_session_detail_database_time()
RETURNS TRIGGER AS $$
BEGIN
  -- The one way to write this column as an application value, for test
  -- fixtures that must CONSTRUCT a specific `updated` instant. Transaction
  -- scoped (`set_config(..., true)`), so it cannot survive onto a pooled
  -- connection, and nothing in `apps/api` or `apps/desktop` sets it.
  IF current_setting('closedloop.database_time_bypass', true) = 'on' THEN
    RETURN NEW;
  END IF;
  NEW.updated_at := clock_timestamp() AT TIME ZONE 'UTC';
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER session_detail_database_time_before_write
BEFORE INSERT OR UPDATE OF updated_at ON "session_detail"
FOR EACH ROW
EXECUTE FUNCTION stamp_session_detail_database_time();
