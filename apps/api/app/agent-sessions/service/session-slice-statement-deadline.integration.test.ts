import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { v7 } from "uuid";
import { afterAll, describe, expect, it, vi } from "vitest";
import {
  sourceIdentityTokenEvent as event,
  readTokenEventRows as readRows,
  syncTokenEvents as sync,
  type TokenEventSyncContext,
} from "@/__tests__/support/agent-sessions/token-event-source-identity.test-fixtures";
import { createComputeTarget } from "@/__tests__/utils/chunked-sync-test-helpers";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { connectFixtureClient } from "@/__tests__/utils/fixture-db";
import {
  getPrismaRawQuerySqlState,
  QUERY_CANCELED_SQLSTATE,
} from "@/lib/db-utils";
import { IndexKeyOrigin } from "@/lib/index-key-lookup";
import { tryAcquireSessionAdvisoryLocks } from "./advisory-locks";
import {
  AGENT_SESSION_UPSERT_TX_MAX_WAIT_MS,
  AGENT_SESSION_UPSERT_TX_TIMEOUT_MS,
} from "./ingest-work-budget";
import { isSliceDeadlineFailure } from "./session-ingest-deadline-report";

const budget = vi.hoisted(() => ({ ms: 5000 }));
vi.mock("./ingest-work-budget", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  AGENT_SESSION_UPSERT_TX_TIMEOUT_MS: budget.ms,
}));

const organizations = createCommittedTestOrganizationTracker();
const SESSION = "ext-iss14750-deadline";
const SLICE_BUDGET_MS = 5000;
const SLICE_SETTLE_BOUND_MS = 10_000;

type Outcome = { error: unknown };

describe.skipIf(!keys().DATABASE_URL)(
  "the session slice's statement timeout (ISS-14750)",
  () => {
    afterAll(() => organizations.cleanup());

    it("cancels a slice statement that outlives the slice budget, rolls the slice back, and frees the session's locks while the blocker still holds", async () => {
      expect(AGENT_SESSION_UPSERT_TX_TIMEOUT_MS).toBe(SLICE_BUDGET_MS);
      expect(SLICE_BUDGET_MS).toBe(AGENT_SESSION_UPSERT_TX_MAX_WAIT_MS);
      expect(SLICE_SETTLE_BOUND_MS).toBe(
        AGENT_SESSION_UPSERT_TX_MAX_WAIT_MS + AGENT_SESSION_UPSERT_TX_TIMEOUT_MS
      );
      const context = await createContext();
      await sync(context, SESSION, "2026-11-09T21:00:00.000Z", [
        event("stored", 0),
      ]);
      const before = await readRows(context, SESSION);
      const sessionBefore = await readSessionUpdatedAt(context);
      const [stored] = before;
      if (!stored) {
        throw new Error("the first sync stored no token event");
      }
      const blocker = await connectFixtureClient(
        "holds the token-event key the slice inserts"
      );
      let outcome: Outcome | undefined;
      let running: Promise<void> | undefined;
      try {
        await blocker.query("BEGIN");
        const {
          rows: [held],
        } = await blocker.query<{ pid: number }>(
          "SELECT pg_backend_pid() AS pid"
        );
        await blocker.query(
          `INSERT INTO agent_session_token_events
             (id, agent_session_id, external_event_id, model, event_created_at)
           VALUES ($1::uuid, $2::uuid, 'held', 'claude-opus-4', $3::timestamp(3))`,
          [v7(), stored.agentSessionId, stored.eventCreatedAt]
        );

        running = sync(context, SESSION, "2026-11-09T21:30:00.000Z", [
          event("stored", 0),
          event("held", 1),
          event("beside-held", 2),
        ]).then(
          () => {
            outcome = { error: undefined };
          },
          (error: unknown) => {
            outcome = { error };
          }
        );
        await vi.waitFor(
          async () => {
            expect(await countBlockedBy(held?.pid)).toBeGreaterThan(0);
          },
          { timeout: SLICE_BUDGET_MS, interval: 50 }
        );

        const settled = await vi.waitFor(
          () => {
            if (outcome === undefined) {
              throw new Error(
                "the slice is still running past its connection wait and transaction budget"
              );
            }
            return outcome;
          },
          { timeout: SLICE_SETTLE_BOUND_MS, interval: 50 }
        );

        expect(getPrismaRawQuerySqlState(settled.error)).toBe(
          QUERY_CANCELED_SQLSTATE
        );
        expect(isSliceDeadlineFailure(settled.error)).toBe(true);
        expect(
          await withDb.tx((tx) =>
            tryAcquireSessionAdvisoryLocks(tx, SESSION, IndexKeyOrigin.Wire)
          )
        ).toBe(true);
      } finally {
        await blocker.query("ROLLBACK");
        await blocker.end();
        await running;
      }

      expect(await readRows(context, SESSION)).toEqual(before);
      expect(await readSessionUpdatedAt(context)).toEqual(sessionBefore);
    });
  }
);

async function createContext(): Promise<TokenEventSyncContext> {
  const organizationId = await organizations.create();
  const user = await createTestUser(organizationId);
  const computeTargetId = await createComputeTarget(
    organizationId,
    user.id,
    "iss14750-deadline-machine"
  );
  return { organizationId, userId: user.id, computeTargetId };
}

async function countBlockedBy(pid: number | undefined): Promise<number> {
  const [row] = await withDb(
    (db) => db.$queryRaw<{ blocked: bigint }[]>`
      SELECT count(*) AS blocked
        FROM pg_stat_activity
       WHERE ${pid ?? null}::int = ANY (pg_blocking_pids(pid))
    `
  );
  return Number(row?.blocked ?? 0);
}

function readSessionUpdatedAt(context: TokenEventSyncContext) {
  return withDb((db) =>
    db.sessionDetail.findFirst({
      where: {
        computeTargetId: context.computeTargetId,
        externalSessionId: SESSION,
      },
      select: { sessionUpdatedAt: true },
    })
  );
}
