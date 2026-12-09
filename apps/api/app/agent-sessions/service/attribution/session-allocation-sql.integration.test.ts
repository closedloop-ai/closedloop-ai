import { type TransactionClient, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it, vi } from "vitest";
import { seedAllocationFixture } from "@/__tests__/support/agent-sessions/attribution/allocation-backfill.test-db";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { allocateSessionUsage } from "./session-allocation-service";
import {
  isSessionAllocationTimeout,
  SESSION_ALLOCATION_STATEMENT_TIMEOUT_MS,
  SessionAllocationBudgetExhaustedError,
} from "./session-allocation-sql";

const tracker = createCommittedTestOrganizationTracker();
const FROZEN_NOW = Date.UTC(2026, 10, 11, 16, 0);
const TIME_LEFT_MS = 90_000;
const SHORT_TIME_LEFT_MS = 500;
const RUNAWAY_SECONDS = 5;

describe.skipIf(!keys().DATABASE_URL)(
  "the allocation statement's transaction",
  () => {
    afterEach(async () => {
      vi.useRealTimers();
      vi.restoreAllMocks();
      await tracker.cleanup();
    });

    it("runs the statement under the statement timeout", async () => {
      const fixture = await seedAllocationFixture(await tracker.create());
      const seen: string[] = [];
      runBeforeStatement(async (db) => {
        const [row] = await db.$queryRaw<{ setting: string }[]>`
          SELECT setting FROM pg_settings WHERE name = 'statement_timeout'
        `;
        seen.push(row?.setting ?? "");
      });

      const result = await allocateSessionUsage(fixture);

      expect(result.ok).toBe(true);
      expect(seen).toEqual([String(SESSION_ALLOCATION_STATEMENT_TIMEOUT_MS)]);
    });

    it("runs the statement under the time left until the deadline", async () => {
      const fixture = await seedAllocationFixture(await tracker.create());
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(FROZEN_NOW);
      const seen: string[] = [];
      runBeforeStatement(async (db) => {
        const [row] = await db.$queryRaw<{ setting: string }[]>`
          SELECT setting FROM pg_settings WHERE name = 'statement_timeout'
        `;
        seen.push(row?.setting ?? "");
      });

      const result = await allocateSessionUsage(
        fixture,
        FROZEN_NOW + TIME_LEFT_MS
      );

      expect(result.ok).toBe(true);
      expect(seen).toEqual([String(TIME_LEFT_MS)]);
    });

    it("is cancelled by Postgres when it outlives the deadline, as a timeout", async () => {
      const fixture = await seedAllocationFixture(await tracker.create());
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(FROZEN_NOW);
      runBeforeStatement(
        (db) =>
          db.$queryRaw`SELECT 1 AS slept FROM pg_sleep(${RUNAWAY_SECONDS}::float8)`
      );

      const error = await allocateSessionUsage(
        fixture,
        FROZEN_NOW + SHORT_TIME_LEFT_MS
      ).catch((caught: unknown) => caught);

      expect(isSessionAllocationTimeout(error)).toBe(true);
    });

    it("starts no statement once the deadline has passed, rather than running it unbounded", async () => {
      const fixture = await seedAllocationFixture(await tracker.create());
      const seen: string[] = [];
      runBeforeStatement(() => {
        seen.push("statement");
        return Promise.resolve();
      });

      const error = await allocateSessionUsage(fixture, Date.now() - 1).catch(
        (caught: unknown) => caught
      );

      expect(error).toBeInstanceOf(SessionAllocationBudgetExhaustedError);
      expect(isSessionAllocationTimeout(error)).toBe(true);
      expect(seen).toEqual([]);
    });

    it("does not read another failure as a timeout", () => {
      expect(isSessionAllocationTimeout(new Error("connection reset"))).toBe(
        false
      );
    });
  }
);

function runBeforeStatement(
  step: (db: TransactionClient) => Promise<unknown>
): void {
  const tx = withDb.tx;
  vi.spyOn(withDb, "tx").mockImplementation((fn, options) =>
    tx(
      (db) =>
        fn(
          new Proxy(db, {
            get(target, property) {
              const value = Reflect.get(target, property);
              if (property !== "$queryRaw") {
                return typeof value === "function" ? value.bind(target) : value;
              }
              return async (
                ...args: Parameters<TransactionClient["$queryRaw"]>
              ) => {
                if (!Array.isArray(args[0])) {
                  await step(target);
                }
                return await target.$queryRaw(...args);
              };
            },
          })
        ),
      options
    )
  );
}
