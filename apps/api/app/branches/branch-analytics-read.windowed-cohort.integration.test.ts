import { LinkType } from "@repo/api/src/types/artifact";
import { BranchParticipationKind } from "@repo/api/src/types/branch";
import {
  BranchActivityAtomVersion,
  BranchActivityAttributionKind,
  BranchActivityEvidenceCompleteness,
  BranchActivitySource,
} from "@repo/api/src/types/branch-activity";
import { BranchListPageMode } from "@repo/api/src/types/branch-list-contract";
import {
  BranchMetricAvailability,
  BranchMetricDisclosure,
} from "@repo/api/src/types/branch-metrics";
import { SessionArtifactLinkKind } from "@repo/api/src/types/session-artifact-link";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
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

vi.mock("@repo/observability/tracing/spans", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@repo/observability/tracing/spans")>();
  return {
    ...actual,
    setAppSpanAttributes: vi.fn(actual.setAppSpanAttributes),
  };
});

import { setAppSpanAttributes } from "@repo/observability/tracing/spans";
import { branchReadService } from "./branch-read-service";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;
const committedOrganizations = createCommittedTestOrganizationTracker();

const READ_AT = new Date("2026-07-03T12:00:00.000Z");
const SEVEN_DAYS = {
  startDate: new Date("2026-06-27T00:00:00.000Z"),
  endDate: new Date("2026-07-03T23:59:59.999Z"),
};
const CURRENT_AT = new Date("2026-07-01T00:00:00.000Z");
const GAP_AT = new Date("2026-06-26T18:00:00.000Z");
const PRIOR_AT = new Date("2026-06-22T00:00:00.000Z");
const SHARED_SPEND_AT = new Date("2026-06-23T00:00:00.000Z");
const OLD_AT = new Date("2026-05-01T00:00:00.000Z");
const EMPTY_WINDOW_OLD_AT = new Date("2026-05-10T00:00:00.000Z");

const BOUNDED: { name: string; query: BranchListQuery }[] = [
  { name: "7-day window", query: { limit: 50, offset: 0, ...SEVEN_DAYS } },
  {
    name: "server page, 7-day window",
    query: {
      limit: 50,
      offset: 0,
      pageMode: BranchListPageMode.Server,
      ...SEVEN_DAYS,
    },
  },
];

const PAST_CUSTOM_RANGE = {
  startDate: new Date("2026-06-29T00:00:00.000Z"),
  endDate: new Date("2026-07-03T00:00:00.000Z"),
};
const PAST_CUSTOM_RANGES: { name: string; query: BranchListQuery }[] = [
  {
    name: "past custom range",
    query: { limit: 50, offset: 0, ...PAST_CUSTOM_RANGE },
  },
  {
    name: "server page, past custom range",
    query: {
      limit: 50,
      offset: 0,
      pageMode: BranchListPageMode.Server,
      ...PAST_CUSTOM_RANGE,
    },
  },
];

const NEVER_CAPTURED_REPOSITORY = "acme/scoped-never-captured";
const NEVER_CAPTURED_REPO_FILTERS: {
  name: string;
  query: BranchListQuery;
  unfiltered: BranchListQuery;
}[] = [
  {
    name: "7-day window, repository filter",
    query: {
      limit: 50,
      offset: 0,
      ...SEVEN_DAYS,
      repository: [NEVER_CAPTURED_REPOSITORY],
    },
    unfiltered: { limit: 50, offset: 0, ...SEVEN_DAYS },
  },
  {
    name: "server page, 7-day window, repositories filter",
    query: {
      limit: 50,
      offset: 0,
      pageMode: BranchListPageMode.Server,
      ...SEVEN_DAYS,
      repositories: [NEVER_CAPTURED_REPOSITORY],
    },
    unfiltered: {
      limit: 50,
      offset: 0,
      pageMode: BranchListPageMode.Server,
      ...SEVEN_DAYS,
    },
  },
];

afterEach(async () => {
  vi.useRealTimers();
  await committedOrganizations.cleanup();
});

describeIfDb("Branch analytics windowed cohort (ISS-13945)", () => {
  it.each(BOUNDED)(
    "$name: equals the reference org holding only the requested and prior windows' branches",
    async ({ query }) => {
      const corpus = await seedOrganization({ outside: OutsideAt.Outside });
      const reference = await seedOrganization({ outside: OutsideAt.Absent });

      const [actual, expected] = await readAt(
        [corpus.organizationId, reference.organizationId],
        query
      );

      expect(actual).toEqual(expected);
      expect(actual.canonicalMetrics?.cohortSize).toBe(2);
    }
  );

  it.each(BOUNDED)(
    "$name: the outside branches' evidence moves the response once they fall in the prior window",
    async ({ query }) => {
      const counted = await seedOrganization({ outside: OutsideAt.Prior });
      const reference = await seedOrganization({ outside: OutsideAt.Absent });

      const [actual, expected] = await readAt(
        [counted.organizationId, reference.organizationId],
        query
      );

      expect(actual.canonicalMetrics?.cohortSize).toBe(4);
      expect(actual.totalSpendUsd).not.toEqual(expected.totalSpendUsd);
      expect(actual.canonicalMetrics?.medianPrSize).not.toEqual(
        expected.canonicalMetrics?.medianPrSize
      );
      expect(actual.canonicalMetrics?.aiSpendUsd.comparison).not.toEqual(
        expected.canonicalMetrics?.aiSpendUsd.comparison
      );
    }
  );

  it("keeps the full corpus for an unbounded request", async () => {
    const corpus = await seedOrganization({ outside: OutsideAt.Outside });

    const [actual] = await readAt([corpus.organizationId], {
      limit: 50,
      offset: 0,
    });

    expect(actual.canonicalMetrics?.cohortSize).toBe(4);
  });

  it.each(BOUNDED)(
    "$name: publishes Total LOC pushed for the window when the org's captured pushes all fall outside both windows",
    async ({ query }) => {
      const { organizationId } = await seedPushCaptureOrganization({
        capturedPushOutsideWindows: true,
      });

      const [actual] = await readAt([organizationId], query);

      expect(actual.canonicalMetrics?.cohortSize).toBe(1);
      expect(actual.canonicalMetrics?.totalLocPushed?.current).toEqual({
        state: BranchMetricAvailability.Partial,
        value: 0,
        disclosure: BranchMetricDisclosure.PushedLocIncomplete,
      });
      expect(setAppSpanAttributes).toHaveBeenCalledWith({
        "branches.analytics.push_capture_observed": true,
      });
    }
  );

  it.each(BOUNDED)(
    "$name: keeps origin/main's window values when every branch falls outside both windows",
    async ({ query }) => {
      const { organizationId } = await seedEmptyWindowOrganization({
        populated: true,
      });

      const [actual] = await readAt([organizationId], query);

      expect(actual.canonicalMetrics?.cohortSize).toBe(0);
      expect(windowScopedFields(actual)).toEqual(ORIGIN_MAIN_EMPTY_WINDOW);
      expect(setAppSpanAttributes).toHaveBeenCalledWith({
        "branches.analytics.push_capture_observed": true,
        "branches.analytics.population_observed": true,
      });
    }
  );

  it.each(PAST_CUSTOM_RANGES)(
    "$name: keeps origin/main's unavailable Active branches when the requested window holds no branch",
    async ({ query }) => {
      const { organizationId } = await seedEmptyWindowOrganization({
        populated: true,
      });

      const [actual] = await readAt([organizationId], query);

      expect(actual.canonicalMetrics?.cohortSize).toBe(0);
      expect(actual.canonicalMetrics?.activeBranches).toEqual(
        ORIGIN_MAIN_PAST_CUSTOM_RANGE_ACTIVE_BRANCHES
      );
      expect(actual.canonicalMetrics?.windowScoped?.activeBranches).toEqual(
        ORIGIN_MAIN_PAST_CUSTOM_RANGE_ACTIVE_BRANCHES
      );
    }
  );

  it.each(BOUNDED)(
    "$name: reads no data for an org with no branch at all, as origin/main does",
    async ({ query }) => {
      const { organizationId } = await seedEmptyWindowOrganization({
        populated: false,
      });

      const [actual] = await readAt([organizationId], query);

      expect(actual.canonicalMetrics?.aiSpendUsd.current).toEqual({
        state: BranchMetricAvailability.NoData,
        value: null,
      });
      expect(actual.canonicalMetrics?.totalLocPushed?.current).toEqual({
        state: BranchMetricAvailability.NoData,
        value: null,
      });
      expect(setAppSpanAttributes).toHaveBeenCalledWith({
        "branches.analytics.push_capture_observed": false,
        "branches.analytics.population_observed": false,
      });
    }
  );

  it.each(NEVER_CAPTURED_REPO_FILTERS)(
    "$name: keeps Total LOC pushed unavailable for a repo that never captured a push while another repo did, as origin/main does",
    async ({ query, unfiltered }) => {
      const organizationId = await seedTwoRepositoryOrganization();

      const [control] = await readAt([organizationId], unfiltered);
      expect(control.canonicalMetrics?.totalLocPushed?.current.value).toBe(17);
      expect(setAppSpanAttributes).toHaveBeenCalledWith({
        "branches.analytics.push_capture_observed": true,
      });

      const [actual] = await readAt([organizationId], query);

      expect(actual.canonicalMetrics?.cohortSize).toBe(1);
      expect(actual.canonicalMetrics?.totalLocPushed?.current).toEqual({
        state: BranchMetricAvailability.Unavailable,
        value: null,
      });
      expect(setAppSpanAttributes).toHaveBeenCalledWith({
        "branches.analytics.push_capture_observed": false,
      });
    }
  );

  it.each(BOUNDED)(
    "$name: keeps Total LOC pushed unavailable for an org that never captured a push",
    async ({ query }) => {
      const { organizationId } = await seedPushCaptureOrganization({
        capturedPushOutsideWindows: false,
      });

      const [actual] = await readAt([organizationId], query);

      expect(actual.canonicalMetrics?.cohortSize).toBe(1);
      expect(actual.canonicalMetrics?.totalLocPushed?.current).toEqual({
        state: BranchMetricAvailability.Unavailable,
        value: null,
      });
      expect(setAppSpanAttributes).toHaveBeenCalledWith({
        "branches.analytics.push_capture_observed": false,
      });
    }
  );
});

const OutsideAt = {
  Outside: "outside",
  Prior: "prior",
  Absent: "absent",
} as const;
type OutsideAt = (typeof OutsideAt)[keyof typeof OutsideAt];

async function readAt(
  organizationIds: readonly string[],
  query: BranchListQuery
) {
  vi.mocked(setAppSpanAttributes).mockClear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(READ_AT);
  try {
    const responses: Awaited<
      ReturnType<typeof branchReadService.getBranchAnalytics>
    >[] = [];
    for (const organizationId of organizationIds) {
      responses.push(
        await branchReadService.getBranchAnalytics(organizationId, query)
      );
    }
    return responses;
  } finally {
    vi.useRealTimers();
  }
}

async function seedOrganization({ outside }: { outside: OutsideAt }) {
  const organizationId = await committedOrganizations.create();
  const user = await createTestUser(organizationId);
  await withDb(async (db) => {
    await seedBranch(db, organizationId, user.id, {
      name: "windowed-current",
      activityAt: CURRENT_AT,
      spend: { usd: 2, at: CURRENT_AT },
      pr: { number: 1, lines: 100, mergedAt: CURRENT_AT },
    });
    const priorBranchId = await seedBranch(db, organizationId, user.id, {
      name: "windowed-prior",
      activityAt: PRIOR_AT,
      spend: { usd: 3, at: PRIOR_AT },
      pr: { number: 2, lines: 50, mergedAt: PRIOR_AT },
    });
    const sharedSessionId = await seedSession(
      db,
      organizationId,
      priorBranchId,
      "windowed-shared",
      user.id,
      { usd: 4, at: SHARED_SPEND_AT }
    );
    if (outside === OutsideAt.Absent) {
      return;
    }
    const oldBranchId = await seedBranch(db, organizationId, user.id, {
      name: "windowed-old",
      activityAt: outside === OutsideAt.Prior ? PRIOR_AT : OLD_AT,
      spend: { usd: 7, at: CURRENT_AT },
      pr: { number: 3, lines: 900, mergedAt: CURRENT_AT },
    });
    await db.artifactLink.create({
      data: {
        organizationId,
        sourceId: sharedSessionId,
        targetId: oldBranchId,
        linkType: LinkType.RelatesTo,
        branchParticipation: BranchParticipationKind.Wrote,
        metadata: { linkKind: SessionArtifactLinkKind.SessionBranch },
      },
      select: { id: true },
    });
    await seedBranch(db, organizationId, user.id, {
      name: "windowed-gap",
      activityAt: outside === OutsideAt.Prior ? PRIOR_AT : GAP_AT,
      spend: { usd: 11, at: CURRENT_AT },
      pr: { number: 4, lines: 400, mergedAt: CURRENT_AT },
    });
  });
  await drainUntilQuiescent();
  return { organizationId };
}

async function seedBranch(
  db: TestDb,
  organizationId: string,
  userId: string,
  branch: {
    name: string;
    activityAt: Date;
    spend: { usd: number; at: Date };
    pr: { number: number; lines: number; mergedAt: Date };
  }
): Promise<string> {
  const branchId = await createBranchArtifact(db, organizationId, branch.name, {
    firstPushedAt: branch.activityAt,
    lastActivityAt: branch.activityAt,
  });
  await seedSession(
    db,
    organizationId,
    branchId,
    branch.name,
    userId,
    branch.spend
  );
  await createCountedPullRequest(db, organizationId, branchId, {
    number: branch.pr.number,
    repositoryFullName: `acme/${branch.name}`,
    additions: branch.pr.lines,
    deletions: 0,
    githubId: `PR_node_${organizationId}_${branch.name}`,
    mergedAt: branch.pr.mergedAt,
  });
  return branchId;
}

async function seedSession(
  db: TestDb,
  organizationId: string,
  branchId: string,
  name: string,
  userId: string,
  spend: { usd: number; at: Date }
): Promise<string> {
  const sessionId = await linkValidSession(
    db,
    organizationId,
    branchId,
    name,
    userId
  );
  await db.sessionDetail.update({
    where: { artifactId: sessionId },
    data: {
      sessionStartedAt: spend.at,
      sessionUpdatedAt: spend.at,
      lastActivityAt: spend.at,
    },
    select: { artifactId: true },
  });
  await db.agentSessionTokenEvent.create({
    data: {
      agentSessionId: sessionId,
      externalEventId: `spend-${name}`,
      model: "claude",
      estimatedCost: spend.usd,
      eventCreatedAt: spend.at,
    },
    select: { id: true },
  });
  return sessionId;
}

async function seedPushCaptureOrganization({
  capturedPushOutsideWindows,
}: {
  capturedPushOutsideWindows: boolean;
}) {
  const organizationId = await committedOrganizations.create();
  const user = await createTestUser(organizationId);
  await withDb(async (db) => {
    await seedBranch(db, organizationId, user.id, {
      name: "capture-current",
      activityAt: CURRENT_AT,
      spend: { usd: 2, at: CURRENT_AT },
      pr: { number: 1, lines: 100, mergedAt: CURRENT_AT },
    });
    const oldBranchId = await seedBranch(db, organizationId, user.id, {
      name: "capture-old",
      activityAt: OLD_AT,
      spend: { usd: 3, at: OLD_AT },
      pr: { number: 2, lines: 50, mergedAt: OLD_AT },
    });
    if (!capturedPushOutsideWindows) {
      return;
    }
    await db.branchActivityAtom.create({
      data: {
        version: BranchActivityAtomVersion.V1,
        organizationId,
        branchArtifactId: oldBranchId,
        source: BranchActivitySource.PushLoc,
        sourceEventId: "capture-old-push",
        occurredAt: OLD_AT,
        attributionKind: BranchActivityAttributionKind.Branch,
        completeness: BranchActivityEvidenceCompleteness.Complete,
        beforeSha: "b".repeat(40),
        afterSha: "c".repeat(40),
        linesAdded: 13,
        linesRemoved: 4,
      },
      select: { id: true },
    });
  });
  await drainUntilQuiescent();
  return { organizationId };
}

const COMPLETE_ZERO = { state: BranchMetricAvailability.Complete, value: 0 };
const NOT_APPLICABLE = {
  state: BranchMetricAvailability.NotApplicable,
  value: null,
};
const ORIGIN_MAIN_EMPTY_WINDOW = {
  aiSpendUsd: {
    current: COMPLETE_ZERO,
    deltaPct: NOT_APPLICABLE,
    series: [0, 0, 0, 0, 0, 0, 0],
  },
  totalLocPushed: {
    current: COMPLETE_ZERO,
    deltaPct: NOT_APPLICABLE,
    series: [0, 0, 0, 0, 0, 0, 0],
  },
  locPerDollar: { current: NOT_APPLICABLE, deltaPct: NOT_APPLICABLE },
  pushedLocPerDollar: { current: NOT_APPLICABLE, deltaPct: NOT_APPLICABLE },
  canonicalLocPerDollar: { current: NOT_APPLICABLE, deltaPct: NOT_APPLICABLE },
  mergeRatePct: { current: NOT_APPLICABLE, deltaPct: NOT_APPLICABLE },
  medianPrSize: {
    current: { state: BranchMetricAvailability.NoData, value: null },
    deltaPct: NOT_APPLICABLE,
  },
  windowScopedAiSpendUsd: COMPLETE_ZERO,
  windowScopedActiveBranches: COMPLETE_ZERO,
};

function windowScopedFields(
  response: Awaited<ReturnType<typeof branchReadService.getBranchAnalytics>>
) {
  const metrics = response.canonicalMetrics;
  const pick = (
    value:
      | {
          current: unknown;
          comparison?: { deltaPct: unknown };
          series?: unknown;
        }
      | undefined
  ) => ({
    current: value?.current,
    deltaPct: value?.comparison?.deltaPct,
    ...(value?.series === undefined ? {} : { series: value.series }),
  });
  return {
    aiSpendUsd: pick(metrics?.aiSpendUsd),
    totalLocPushed: pick(metrics?.totalLocPushed),
    locPerDollar: pick(metrics?.locPerDollar),
    pushedLocPerDollar: pick(metrics?.pushedLocPerDollar),
    canonicalLocPerDollar: pick(metrics?.canonicalLocPerDollar),
    mergeRatePct: pick(metrics?.mergeRatePct),
    medianPrSize: pick(metrics?.medianPrSize),
    windowScopedAiSpendUsd: metrics?.windowScoped?.aiSpendUsd.current,
    windowScopedActiveBranches: metrics?.windowScoped?.activeBranches.current,
  };
}

async function seedEmptyWindowOrganization({
  populated,
}: {
  populated: boolean;
}) {
  const organizationId = await committedOrganizations.create();
  const user = await createTestUser(organizationId);
  if (!populated) {
    return { organizationId };
  }
  await withDb(async (db) => {
    const branchIds = [
      await seedBranch(db, organizationId, user.id, {
        name: "empty-window-merged",
        activityAt: OLD_AT,
        spend: { usd: 3, at: OLD_AT },
        pr: { number: 1, lines: 40, mergedAt: OLD_AT },
      }),
      await seedBranch(db, organizationId, user.id, {
        name: "empty-window-old",
        activityAt: EMPTY_WINDOW_OLD_AT,
        spend: { usd: 5, at: EMPTY_WINDOW_OLD_AT },
        pr: { number: 2, lines: 60, mergedAt: EMPTY_WINDOW_OLD_AT },
      }),
    ];
    for (const [index, branchId] of branchIds.entries()) {
      await db.branchActivityAtom.create({
        data: {
          version: BranchActivityAtomVersion.V1,
          organizationId,
          branchArtifactId: branchId,
          source: BranchActivitySource.PushLoc,
          sourceEventId: `empty-window-push-${index}`,
          occurredAt: OLD_AT,
          attributionKind: BranchActivityAttributionKind.Branch,
          completeness: BranchActivityEvidenceCompleteness.Complete,
          beforeSha: "b".repeat(40),
          afterSha: "c".repeat(40),
          linesAdded: 13,
          linesRemoved: 4,
        },
        select: { id: true },
      });
    }
  });
  await drainUntilQuiescent();
  return { organizationId };
}

const ORIGIN_MAIN_PAST_CUSTOM_RANGE_ACTIVE_BRANCHES = {
  current: { state: BranchMetricAvailability.Unavailable, value: null },
};

async function seedTwoRepositoryOrganization(): Promise<string> {
  const organizationId = await committedOrganizations.create();
  const user = await createTestUser(organizationId);
  await withDb(async (db) => {
    await seedBranch(db, organizationId, user.id, {
      name: "scoped-never-captured",
      activityAt: CURRENT_AT,
      spend: { usd: 2, at: CURRENT_AT },
      pr: { number: 1, lines: 100, mergedAt: CURRENT_AT },
    });
    const capturedBranchId = await createBranchArtifact(
      db,
      organizationId,
      "scoped-captured",
      { firstPushedAt: CURRENT_AT, lastActivityAt: CURRENT_AT }
    );
    await seedSession(
      db,
      organizationId,
      capturedBranchId,
      "scoped-captured",
      user.id,
      { usd: 3, at: CURRENT_AT }
    );
    await db.branchActivityAtom.create({
      data: {
        version: BranchActivityAtomVersion.V1,
        organizationId,
        branchArtifactId: capturedBranchId,
        source: BranchActivitySource.PushLoc,
        sourceEventId: "scoped-captured-push",
        occurredAt: CURRENT_AT,
        attributionKind: BranchActivityAttributionKind.Branch,
        completeness: BranchActivityEvidenceCompleteness.Complete,
        beforeSha: "b".repeat(40),
        afterSha: "c".repeat(40),
        linesAdded: 13,
        linesRemoved: 4,
      },
      select: { id: true },
    });
  });
  await drainUntilQuiescent();
  return organizationId;
}
