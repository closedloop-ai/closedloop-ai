import { BranchListPageMode } from "@repo/api/src/types/branch-list-contract";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ACTIVITY_AT,
  createBranchArtifact,
  createCountedPullRequest,
  linkValidSession,
  type TestDb,
} from "@/__tests__/support/branches/visible-branch.test-fixtures";
import { drainUntilQuiescent } from "@/__tests__/support/stored-values/drain-until-quiescent";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import type { BranchListQuery } from "./branch-list-query";

const control = vi.hoisted(() => ({
  /** The reference read: no early start, so `settle` reads on the projection's ids. */
  factsAtSettleOnly: false,
  /** A branch id hydration leaves out, so the hydrated ids differ from S1's. */
  dropFromHydration: undefined as string | undefined,
}));

vi.mock("./branch-metric-facts-start", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./branch-metric-facts-start")>();
  return {
    startMetricFactsOnCohort: (
      ...args: Parameters<typeof actual.startMetricFactsOnCohort>
    ) => {
      const facts = actual.startMetricFactsOnCohort(...args);
      return control.factsAtSettleOnly
        ? { ...facts, provide: () => undefined }
        : facts;
    },
  };
});

vi.mock("./branch-read-service/persisted-row-read", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("./branch-read-service/persisted-row-read")
    >();
  return {
    ...actual,
    getBranchAnalyticsRows: async (
      ...args: Parameters<typeof actual.getBranchAnalyticsRows>
    ) =>
      (await actual.getBranchAnalyticsRows(...args)).filter(
        (row) => row.id !== control.dropFromHydration
      ),
  };
});

vi.mock("./branch-cohort-cost-facts", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./branch-cohort-cost-facts")>();
  return { readCohortCostFacts: vi.fn(actual.readCohortCostFacts) };
});

import { readCohortCostFacts } from "./branch-cohort-cost-facts";
import { branchReadService } from "./branch-read-service";

/**
 * ISS-13945 #2: the PR and cost facts start on S1's candidate ids instead of
 * the hydrated ids. The response must not change, including when hydration
 * drops a candidate and `settle` has to read again.
 *
 * The reference read takes no early start, so its facts are read once, at
 * `settle`, on exactly the ids the projection uses: what the facts were before
 * the change whenever the started read was reused. Real Postgres, so the facts
 * are the production SQL's answer over a seeded cohort.
 */

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;
const committedOrganizations = createCommittedTestOrganizationTracker();

const READ_AT = new Date("2026-07-03T12:00:00.000Z");
const WINDOW = {
  startDate: new Date("2026-06-27T00:00:00.000Z"),
  endDate: new Date("2026-07-03T23:59:59.000Z"),
};

const QUERIES: { name: string; query: BranchListQuery }[] = [
  { name: "all time", query: { limit: 50, offset: 0 } },
  { name: "7-day window", query: { limit: 50, offset: 0, ...WINDOW } },
  {
    name: "server page, 7-day window",
    query: {
      limit: 50,
      offset: 0,
      pageMode: BranchListPageMode.Server,
      ...WINDOW,
    },
  },
];

afterEach(async () => {
  control.factsAtSettleOnly = false;
  control.dropFromHydration = undefined;
  vi.useRealTimers();
  await committedOrganizations.cleanup();
});

describeIfDb("Branch analytics facts started on S1's ids (ISS-13945)", () => {
  it.each(QUERIES)(
    "$name: returns the response the facts read on the projection's ids give",
    async ({ query }) => {
      const { organizationId } = await seedCohort();

      const [started, reference] = await readBothWays(organizationId, query);

      expect(started).toEqual(reference);
    }
  );

  it.each(QUERIES)(
    "$name: returns that response when hydration drops a candidate",
    async ({ query }) => {
      const { organizationId, costlierBranchId } = await seedCohort();
      const [full] = await readBothWays(organizationId, query);

      control.dropFromHydration = costlierBranchId;
      const [started, reference] = await readBothWays(organizationId, query);

      expect(started).toEqual(reference);
      // The dropped branch's facts move the cards, so facts read for S1's
      // cohort could not have produced this response.
      expect(reference.totalSpendUsd).not.toEqual(full.totalSpendUsd);
      expect(reference.canonicalMetrics?.medianPrSize).not.toEqual(
        full.canonicalMetrics?.medianPrSize
      );
    }
  );

  it("starts the cost facts on S1's candidates and reads again on the hydrated ids", async () => {
    const { organizationId, cheaperBranchId, costlierBranchId } =
      await seedCohort();
    control.dropFromHydration = costlierBranchId;
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(READ_AT);
    vi.mocked(readCohortCostFacts).mockClear();

    await branchReadService.getBranchAnalytics(
      organizationId,
      QUERIES[0].query
    );

    const idsRead = vi
      .mocked(readCohortCostFacts)
      .mock.calls.map(([, ids]) => [...ids].sort());
    expect(idsRead).toEqual([
      [cheaperBranchId, costlierBranchId].sort(),
      [cheaperBranchId],
    ]);
  });
});

/** The read as shipped, then the reference read, at one pinned instant. */
async function readBothWays(organizationId: string, query: BranchListQuery) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(READ_AT);
  try {
    control.factsAtSettleOnly = false;
    const started = await branchReadService.getBranchAnalytics(
      organizationId,
      query
    );
    control.factsAtSettleOnly = true;
    const reference = await branchReadService.getBranchAnalytics(
      organizationId,
      query
    );
    return [started, reference] as const;
  } finally {
    control.factsAtSettleOnly = false;
    vi.useRealTimers();
  }
}

/**
 * Two Product-visible branches, each with its own spend and its own merged PR,
 * sized so that dropping either one changes AI spend and Median PR size.
 */
async function seedCohort() {
  const organizationId = await committedOrganizations.create();
  const user = await createTestUser(organizationId);
  const [cheaperBranchId, costlierBranchId] = await withDb(async (db) => [
    await seedBranch(db, organizationId, user.id, {
      name: "facts-start-a",
      costUsd: 2,
      prNumber: 1,
      prLines: 100,
    }),
    await seedBranch(db, organizationId, user.id, {
      name: "facts-start-b",
      costUsd: 5,
      prNumber: 2,
      prLines: 300,
    }),
  ]);
  await drainUntilQuiescent();
  return { organizationId, cheaperBranchId, costlierBranchId };
}

async function seedBranch(
  db: TestDb,
  organizationId: string,
  userId: string,
  branch: { name: string; costUsd: number; prNumber: number; prLines: number }
): Promise<string> {
  const branchId = await createBranchArtifact(db, organizationId, branch.name, {
    firstPushedAt: ACTIVITY_AT,
  });
  const sessionId = await linkValidSession(
    db,
    organizationId,
    branchId,
    branch.name,
    userId
  );
  await db.agentSessionTokenEvent.create({
    data: {
      agentSessionId: sessionId,
      externalEventId: `spend-${branch.name}`,
      model: "claude",
      estimatedCost: branch.costUsd,
      eventCreatedAt: ACTIVITY_AT,
    },
    select: { id: true },
  });
  await createCountedPullRequest(db, organizationId, branchId, {
    number: branch.prNumber,
    repositoryFullName: `acme/${branch.name}`,
    additions: branch.prLines,
    deletions: 0,
    githubId: `PR_node_${branch.name}`,
    mergedAt: ACTIVITY_AT,
  });
  return branchId;
}
