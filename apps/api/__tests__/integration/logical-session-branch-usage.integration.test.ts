import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { v7 } from "uuid";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  seedBranchWrittenBy,
  seedComputeTargetPair,
  seedSessionCopy,
} from "@/__tests__/support/agent-sessions/logical-session-copies.test-fixtures";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import {
  distinctSessionCostMap,
  sumDistinctSessionUsage,
} from "@/app/branches/branch-read-service/distinct-session-usage";
import {
  getSessionUsageByBranch,
  type SessionUsage,
  type SessionUsageDateWindow,
} from "@/app/branches/branch-read-service/session-usage-window";
import { getSessionBranchCounts } from "@/app/branches/session-branch-divisor";

const organizations = createCommittedTestOrganizationTracker();
const BEFORE_WINDOW = new Date("2026-11-01T08:00:00.000Z");
const STARTED_AT = new Date("2026-11-01T09:00:00.000Z");
const IN_WINDOW = new Date("2026-11-01T10:00:00.000Z");
const WINDOW: SessionUsageDateWindow = {
  startDate: new Date("2026-11-01T09:30:00.000Z"),
  endDate: new Date("2026-11-01T10:30:00.000Z"),
};

const MERGED_COST = 1.25;
const MERGED_INPUT = 125;
const MERGED_WINDOWED_COST = 0.85;
const MERGED_WINDOWED_INPUT = 85;
const FORK_COST = 1.1;
const FORK_INPUT = 110;

type World = {
  organizationId: string;
  canonical: string;
  fork: string;
  bothCopiesBranchId: string;
  copyOnlyBranchId: string;
};

let world: World;

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-12817 Branch usage over logical sessions",
  () => {
    beforeAll(async () => {
      world = await seedWorld();
    });

    afterAll(() => organizations.cleanup());

    it("lists a branch both copies wrote with one merged row and counts its usage once", async () => {
      const usage = await readUsage(world.bothCopiesBranchId);

      expect(rowsOf(usage)).toEqual(
        sortById([
          { id: world.canonical, cost: MERGED_COST, input: MERGED_INPUT },
          { id: world.fork, cost: FORK_COST, input: FORK_INPUT },
        ])
      );
      expect(usage?.sessionIds.sort()).toEqual(
        [world.canonical, world.fork].sort()
      );
      expect(usage?.estimatedCostUsd).toBeCloseTo(MERGED_COST + FORK_COST, 6);
      expect(usage?.inputTokens).toBe(MERGED_INPUT + FORK_INPUT);
    });

    it("names the merged row by its canonical copy when only the other copy wrote the branch", async () => {
      const usage = await readUsage(world.copyOnlyBranchId);

      expect(rowsOf(usage)).toEqual([
        { id: world.canonical, cost: MERGED_COST, input: MERGED_INPUT },
      ]);
      expect(usage?.estimatedCostUsd).toBeCloseTo(MERGED_COST, 6);
      expect(usage?.inputTokens).toBe(MERGED_INPUT);
    });

    it("counts each in-window event once under a window, for either link", async () => {
      const both = await readUsage(world.bothCopiesBranchId, WINDOW);
      const copyOnly = await readUsage(world.copyOnlyBranchId, WINDOW);

      expect(rowsOf(both)).toEqual(
        sortById([
          {
            id: world.canonical,
            cost: MERGED_WINDOWED_COST,
            input: MERGED_WINDOWED_INPUT,
          },
          { id: world.fork, cost: FORK_COST, input: FORK_INPUT },
        ])
      );
      expect(both?.estimatedCostUsd).toBeCloseTo(
        MERGED_WINDOWED_COST + FORK_COST,
        6
      );
      expect(rowsOf(copyOnly)).toEqual([
        {
          id: world.canonical,
          cost: MERGED_WINDOWED_COST,
          input: MERGED_WINDOWED_INPUT,
        },
      ]);
    });

    it("totals and prices the merged session once across both branches", async () => {
      const usageByBranch = await withDb((db) =>
        getSessionUsageByBranch(db, world.organizationId, [
          world.bothCopiesBranchId,
          world.copyOnlyBranchId,
        ])
      );

      const totals = sumDistinctSessionUsage(usageByBranch);
      expect(totals.estimatedCostUsd).toBeCloseTo(MERGED_COST + FORK_COST, 6);
      expect(totals.inputTokens).toBe(MERGED_INPUT + FORK_INPUT);
      expect(distinctSessionCostMap(usageByBranch)).toEqual({
        [world.canonical]: MERGED_COST,
        [world.fork]: FORK_COST,
      });
    });

    it("divides the merged session's cost by every branch either copy wrote", async () => {
      const counts = await withDb((db) =>
        getSessionBranchCounts(db, world.organizationId, [
          world.canonical,
          world.fork,
        ])
      );

      expect(counts).toEqual(
        new Map([
          [world.canonical, 2],
          [world.fork, 1],
        ])
      );
    });
  }
);

async function readUsage(
  branchId: string,
  dateWindow?: SessionUsageDateWindow
): Promise<SessionUsage | undefined> {
  const usageByBranch = await withDb((db) =>
    getSessionUsageByBranch(db, world.organizationId, [branchId], {
      ...(dateWindow ? { dateWindow } : {}),
    })
  );
  return usageByBranch.get(branchId);
}

function rowsOf(usage: SessionUsage | undefined) {
  return sortById(
    (usage?.sessions ?? []).map((session) => ({
      id: session.sessionId,
      cost: session.estimatedCostUsd,
      input: session.inputTokens,
    }))
  );
}

function sortById<T extends { id: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => a.id.localeCompare(b.id));
}

async function seedWorld(): Promise<World> {
  const organizationId = await organizations.create();
  const owner = await createTestUser(organizationId);
  const { lower, higher } = await seedComputeTargetPair(
    organizationId,
    owner.id
  );
  const externalId = `iss12817-branch-usage-${v7()}`;
  const shared = [
    { id: "e1", cost: 0.4, input: 40, at: BEFORE_WINDOW },
    { id: "e2", cost: 0.6, input: 60, at: IN_WINDOW },
  ];
  const canonical = await seedSessionCopy(organizationId, owner.id, {
    computeTargetId: lower,
    externalSessionId: externalId,
    startedAt: STARTED_AT,
    cost: 1,
    input: 100,
    events: shared,
  });
  const copy = await seedSessionCopy(organizationId, owner.id, {
    computeTargetId: higher,
    externalSessionId: externalId,
    startedAt: STARTED_AT,
    cost: 1.25,
    input: 125,
    events: [...shared, { id: "e3", cost: 0.25, input: 25, at: IN_WINDOW }],
  });
  const fork = await seedSessionCopy(organizationId, owner.id, {
    computeTargetId: lower,
    externalSessionId: `${externalId}-fork`,
    startedAt: STARTED_AT,
    cost: FORK_COST,
    input: FORK_INPUT,
    events: [{ id: "f1", cost: FORK_COST, input: FORK_INPUT, at: IN_WINDOW }],
  });
  const bothCopiesBranchId = await seedBranchWrittenBy(
    organizationId,
    owner.id,
    [canonical, copy, fork]
  );
  const copyOnlyBranchId = await seedBranchWrittenBy(organizationId, owner.id, [
    copy,
  ]);
  return {
    organizationId,
    canonical,
    fork,
    bothCopiesBranchId,
    copyOnlyBranchId,
  };
}
