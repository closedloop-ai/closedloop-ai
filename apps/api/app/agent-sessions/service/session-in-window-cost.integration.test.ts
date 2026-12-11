import { TokenCostCompleteness } from "@repo/api/src/types/token-cost-provenance";
import { Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { v7 } from "uuid";
import { afterEach, describe, expect, it } from "vitest";
import {
  seedKeyedSessions,
  seedSessionWorld,
} from "@/__tests__/integration/session-list-compiled.test-helpers";
import { createComputeTarget } from "@/__tests__/utils/chunked-sync-test-helpers";
import {
  createCommittedTestOrganizationTracker,
  createTestSessionDetail,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { buildUsageSummary } from "./usage-summary";

/**
 * ISS-14615: the Sessions list's Estimated session cost is the matched
 * sessions' spend from token events inside the range, each session once —
 * not the headline's lifetime `estimated_cost`. Driven through
 * `buildUsageSummary` against real Postgres, so the cohort and the event
 * bounds are the production statements.
 */

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;
const committed = createCommittedTestOrganizationTracker();

afterEach(async () => {
  await committed.cleanup();
});

const WINDOW_START = "2026-07-10T15:00:00.000Z";
const WINDOW_END = "2026-07-31T00:00:00.000Z";
const ACTIVE_IN_WINDOW = new Date("2026-07-20T09:00:00.000Z");
/** Before the start instant but on its UTC day, so it is an in-window day. */
const START_DAY_EARLY = new Date("2026-07-10T02:00:00.000Z");
const BEFORE_WINDOW = new Date("2026-07-01T09:00:00.000Z");
const AFTER_WINDOW = new Date("2026-08-02T09:00:00.000Z");

describeIfDb("Sessions in-window estimated cost (ISS-14615)", () => {
  it("sums only in-window spend of the matched sessions, each once", async () => {
    const { organizationId, userId } = await seedOrgWithOwner();
    const first = await seedSession(organizationId, userId, "first", 900);
    await seedEvents(first, [
      { at: ACTIVE_IN_WINDOW, cost: 2 },
      { at: START_DAY_EARLY, cost: 0.5 },
      { at: BEFORE_WINDOW, cost: 400 },
      { at: AFTER_WINDOW, cost: 300 },
    ]);
    const second = await seedSession(organizationId, userId, "second", 50);
    await seedEvents(second, [{ at: ACTIVE_IN_WINDOW, cost: 1.25 }]);
    // Matched (active in range) with no in-window event: a measured zero.
    const idle = await seedSession(organizationId, userId, "idle", 7);
    await seedEvents(idle, [{ at: BEFORE_WINDOW, cost: 7 }]);

    const summary = await buildUsageSummary(usageInput(organizationId));

    expect(summary.totalSessions).toBe(3);
    expect(summary.inWindowEstimatedCost).toEqual({
      measuredCount: 3,
      populationCount: 3,
      totalUsd: 3.75,
    });
    // The headline keeps its lifetime meaning; the two are not one figure.
    expect(summary.totalEstimatedCost).not.toBe(3.75);
  });

  it("reports the priced sessions' subtotal when one in-window event is unpriced", async () => {
    const { organizationId, userId } = await seedOrgWithOwner();
    const priced = await seedSession(organizationId, userId, "priced", 4);
    await seedEvents(priced, [{ at: ACTIVE_IN_WINDOW, cost: 4 }]);
    const unpriced = await seedSession(organizationId, userId, "unpriced", 1);
    await seedEvents(unpriced, [
      { at: ACTIVE_IN_WINDOW, cost: 1 },
      { at: ACTIVE_IN_WINDOW, cost: null },
    ]);

    const summary = await buildUsageSummary(usageInput(organizationId));

    expect(summary.inWindowEstimatedCost).toEqual({
      measuredCount: 1,
      measuredSubsetTotalUsd: 4,
      populationCount: 2,
    });
  });

  it("ignores an unpriced event outside the window", async () => {
    const { organizationId, userId } = await seedOrgWithOwner();
    const session = await seedSession(organizationId, userId, "old-gap", 2);
    await seedEvents(session, [
      { at: ACTIVE_IN_WINDOW, cost: 2 },
      { at: BEFORE_WINDOW, cost: null },
    ]);

    const summary = await buildUsageSummary(usageInput(organizationId));

    expect(summary.inWindowEstimatedCost).toEqual({
      measuredCount: 1,
      populationCount: 1,
      totalUsd: 2,
    });
  });

  it("does not measure a session with stored usage and no token event history", async () => {
    const { organizationId, userId } = await seedOrgWithOwner();
    const priced = await seedSession(organizationId, userId, "priced", 4);
    await seedEvents(priced, [{ at: ACTIVE_IN_WINDOW, cost: 4 }]);
    // Synced without tokenEvents: its lifetime cost says it spent, and no
    // event says when, so it is not a measured zero.
    await seedSession(organizationId, userId, "no-history", 9);

    const summary = await buildUsageSummary(usageInput(organizationId));

    expect(summary.inWindowEstimatedCost).toEqual({
      measuredCount: 1,
      measuredSubsetTotalUsd: 4,
      populationCount: 2,
    });
  });

  it("does not measure a session whose in-window event cost is a partial subtotal", async () => {
    const { organizationId, userId } = await seedOrgWithOwner();
    const priced = await seedSession(organizationId, userId, "priced", 4);
    await seedEvents(priced, [{ at: ACTIVE_IN_WINDOW, cost: 4 }]);
    const partial = await seedSession(organizationId, userId, "partial", 3);
    await seedEvents(partial, [
      {
        at: ACTIVE_IN_WINDOW,
        cost: 3,
        completeness: TokenCostCompleteness.Partial,
      },
    ]);

    const summary = await buildUsageSummary(usageInput(organizationId));

    expect(summary.inWindowEstimatedCost).toEqual({
      measuredCount: 1,
      measuredSubsetTotalUsd: 4,
      populationCount: 2,
    });
  });

  it("counts an event two copies of one session hold once", async () => {
    const world = await seedSessionWorld();
    committed.track(world.organizationId);
    const owner = world.ownerIds[0];
    const higherTarget = await createComputeTarget(
      world.organizationId,
      owner,
      `iss14615-${v7()}`
    );
    const [canonicalTarget, copyTarget] = [
      world.computeTargetId,
      higherTarget,
    ].sort();
    const externalSessionId = `iss14615-${v7()}`;
    const session = (computeTargetId: string, cost: number | null) => ({
      startedAt: ACTIVE_IN_WINDOW,
      lastActivityAt: ACTIVE_IN_WINDOW,
      createdById: owner,
      computeTargetId,
      externalSessionId,
      cost,
    });
    const ids = await seedKeyedSessions(world, {
      canonical: session(canonicalTarget, 1),
      copy: session(copyTarget, null),
    });
    const canonicalId = ids.get("canonical") ?? "";
    const copyId = ids.get("copy") ?? "";
    await seedEvents(canonicalId, [
      { at: ACTIVE_IN_WINDOW, cost: 1, externalEventId: "shared" },
    ]);
    await seedEvents(copyId, [
      { at: ACTIVE_IN_WINDOW, cost: 1, externalEventId: "shared" },
      { at: ACTIVE_IN_WINDOW, cost: 2, externalEventId: "copy-only" },
    ]);
    const copyRow = await withDb((db) =>
      db.sessionDetail.findUnique({
        where: { artifactId: copyId },
        select: { canonicalCopyId: true },
      })
    );
    // Positive signal: the copy trigger folded the copy under the canonical row.
    expect(copyRow?.canonicalCopyId).toBe(canonicalId);

    const summary = await buildUsageSummary(usageInput(world.organizationId));

    expect(summary.inWindowEstimatedCost).toEqual({
      measuredCount: 1,
      populationCount: 1,
      totalUsd: 3,
    });
  });

  it("states a measured zero for an empty matching population", async () => {
    const { organizationId } = await seedOrgWithOwner();

    const summary = await buildUsageSummary(usageInput(organizationId));

    expect(summary.inWindowEstimatedCost).toEqual({
      measuredCount: 0,
      populationCount: 0,
      totalUsd: 0,
    });
  });
});

function usageInput(organizationId: string) {
  return {
    organizationId,
    filters: { startDate: WINDOW_START, endDate: WINDOW_END },
  };
}

async function seedOrgWithOwner() {
  const organizationId = await committed.create();
  const owner = await createTestUser(organizationId);
  return { organizationId, userId: owner.id };
}

function seedSession(
  organizationId: string,
  userId: string,
  label: string,
  lifetimeCost: number
): Promise<string> {
  return createTestSessionDetail({
    organizationId,
    userId,
    label,
    sessionTimestamp: ACTIVE_IN_WINDOW,
    cost: { estimatedCost: lifetimeCost, billingMode: "api", dataRevision: 1 },
  });
}

async function seedEvents(
  sessionId: string,
  events: readonly {
    at: Date;
    cost: number | null;
    completeness?: TokenCostCompleteness;
    externalEventId?: string;
  }[]
) {
  await withDb((db) =>
    db.agentSessionTokenEvent.createMany({
      data: events.map((event) => ({
        id: v7(),
        agentSessionId: sessionId,
        externalEventId: event.externalEventId ?? v7(),
        model: "claude-opus-4",
        inputTokens: 10n,
        estimatedCost:
          event.cost === null ? null : new Prisma.Decimal(event.cost),
        eventCreatedAt: event.at,
        costCompleteness: event.completeness ?? null,
      })),
    })
  );
}
