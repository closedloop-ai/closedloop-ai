import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createDbAcquisitionBudget,
  gateDbAcquisitions,
  withDbAcquisitionBudget,
} from "../../acquisition-budget";
import {
  DB_ACQUISITION_BUDGET_MAX,
  DB_POOL_MAX_DATABASE_URL_DEFAULT,
} from "../../pool-config";
import {
  type EphemeralDbContext,
  setupEphemeralDb,
  teardownEphemeralDb,
} from "../../scripts/seed/__tests__/fixtures/ephemeral-db";
import { settleAll } from "../test-helpers/settle-all";

const TEN_RELATIONS = {
  users: true,
  teams: true,
  projects: true,
  artifacts: true,
  agents: true,
  prompts: true,
  computeTargets: true,
  sessionTranscripts: true,
  commentThreads: true,
  customFields: true,
} as const;

const RELATION_EDGES = Object.keys(TEN_RELATIONS).length;

const FIXTURE_POOL_MAX = RELATION_EDGES + 1;

describe.skipIf(!process.env.DATABASE_URL)(
  "acquisition budget against a real Prisma fan-out (integration)",
  () => {
    let ctx: EphemeralDbContext;
    const counts = { inFlight: 0, peak: 0, acquired: 0 };

    beforeAll(async () => {
      ctx = await setupEphemeralDb({ poolMax: FIXTURE_POOL_MAX });

      gateDbAcquisitions(ctx._pool);

      ctx._pool.on("acquire", () => {
        counts.inFlight += 1;
        counts.acquired += 1;
        counts.peak = Math.max(counts.peak, counts.inFlight);
      });
      ctx._pool.on("release", () => {
        counts.inFlight -= 1;
      });

      const warmed = await Promise.allSettled(
        Array.from({ length: observablePeakCeiling() }, () =>
          ctx._pool.connect()
        )
      );

      await settleAll(
        warmed.map((outcome) => () => {
          if (outcome.status === "rejected") {
            return Promise.reject(outcome.reason);
          }
          outcome.value.release();
          return Promise.resolve();
        }),
        "pool warm-up failed"
      );
    });

    afterAll(async () => {
      await teardownEphemeralDb(ctx);
    });

    beforeEach(() => {
      counts.peak = 0;
      counts.acquired = 0;
    });

    const observablePeakCeiling = () =>
      Math.min(RELATION_EDGES, ctx._pool.options.max);

    const readWithTenRelations = () =>
      ctx.prisma.organization.findMany({
        where: { id: ctx.organizationId },
        include: TEN_RELATIONS,
      });

    it("holds the pool ceiling the fixture was asked for", () => {
      expect(ctx._pool.options.max).toBe(FIXTURE_POOL_MAX);

      expect(FIXTURE_POOL_MAX).not.toBe(DB_POOL_MAX_DATABASE_URL_DEFAULT);
    });

    it("fans out past the budget when no scope is open", async () => {
      expect(
        observablePeakCeiling(),
        `pool max ${ctx._pool.options.max} across ${RELATION_EDGES} relations cannot exceed a budget of ${DB_ACQUISITION_BUDGET_MAX}, so the fan-out below is not observable`
      ).toBeGreaterThan(DB_ACQUISITION_BUDGET_MAX);

      await readWithTenRelations();

      expect(counts.acquired).toBeGreaterThan(RELATION_EDGES);
      expect(counts.peak).toBeGreaterThan(DB_ACQUISITION_BUDGET_MAX);
    });

    it("bounds the same read to the budget inside a scope", async () => {
      await withDbAcquisitionBudget(
        async () => await readWithTenRelations(),
        createDbAcquisitionBudget()
      );

      expect(counts.acquired).toBeGreaterThan(RELATION_EDGES);
      expect(counts.peak).toBeLessThanOrEqual(DB_ACQUISITION_BUDGET_MAX);
    });

    it("returns identical rows gated and ungated", async () => {
      const ungated = await readWithTenRelations();
      const gated = await withDbAcquisitionBudget(
        async () => await readWithTenRelations(),
        createDbAcquisitionBudget()
      );

      expect(JSON.stringify(gated)).toBe(JSON.stringify(ungated));
    });
  }
);
