import { GitHubPRState as ApiGitHubPRState } from "@repo/api/src/types/github";
import {
  InsightsPeriod,
  InsightsScope,
  InsightsTileAvailabilityState,
} from "@repo/api/src/types/insights";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async () =>
  (await import("@/__tests__/support/insights/service.test-db")).databaseMock()
);
vi.mock("./unmeasured-delivery-resync", () => ({
  scheduleUnmeasuredDeliveryResync: vi.fn(),
}));
vi.mock("./delivery-pull-request-facts", () => ({
  readDeliveryPullRequestFacts: vi.fn(),
}));

import { withDb } from "@repo/database";
import {
  identityRow,
  makeFakeDb,
  ORG,
} from "@/__tests__/support/insights/service.test-db";
import type { MergedPrVerificationCensus } from "./delivery-measurement";
import { readDeliveryPullRequestFacts } from "./delivery-pull-request-facts";
import { insightsService } from "./service";
import { scheduleUnmeasuredDeliveryResync } from "./unmeasured-delivery-resync";

const USER = "user-1";
const ORG_CTX = { organizationId: ORG, userId: USER, scope: InsightsScope.Org };
const NOW = new Date("2026-06-09T12:00:00.000Z");
const MERGED_AT = new Date("2026-06-08T00:00:00.000Z");
const HOUR = 3_600_000;

function mergedPrRows() {
  return [
    {
      mergedAt: MERGED_AT,
      prState: ApiGitHubPRState.Merged,
      id: "pr-1",
      number: 1,
      githubId: "gh-1",
      additions: 900,
      deletions: 100,
      repositoryId: "r1",
      repositoryFullName: "acme/closedloop-ai",
      branchArtifactId: "b1",
      repository: { name: "closedloop-ai" },
      branchArtifact: { createdAt: new Date(MERGED_AT.getTime() - 2 * HOUR) },
    },
    {
      mergedAt: MERGED_AT,
      prState: ApiGitHubPRState.Merged,
      id: "pr-2",
      number: 2,
      githubId: "gh-2",
      additions: 400,
      deletions: 100,
      repositoryId: "r2",
      repositoryFullName: "acme/web",
      branchArtifactId: "b2",
      repository: { name: "web" },
      branchArtifact: { createdAt: new Date(MERGED_AT.getTime() - 3 * HOUR) },
    },
  ];
}

const UNVERIFIED = {
  hasSessionLinkedMergedPrs: true,
  hasVerifiedMergedPrs: false,
};
const VERIFIED = {
  hasSessionLinkedMergedPrs: true,
  hasVerifiedMergedPrs: true,
};
const NO_LINKED_MERGED_PRS = {
  hasSessionLinkedMergedPrs: false,
  hasVerifiedMergedPrs: false,
};

function fakeDbFor(census: MergedPrVerificationCensus) {
  return makeFakeDb({
    mergedPrs: mergedPrRows(),
    mergedPrVerificationCensus: census,
    costSum: 412.5,
    closedPrs: [identityRow("closed-1", 11)],
    priorMergedPrs: [identityRow("prior-1", 12)],
    counts: () => 2,
  });
}

async function getDeliveryWith(
  census: MergedPrVerificationCensus
): ReturnType<typeof insightsService.getDelivery> {
  const { db } = fakeDbFor(census);
  vi.mocked(withDb).mockImplementation((cb) =>
    Promise.resolve(cb(db as never))
  );
  return await insightsService.getDelivery(
    ORG_CTX,
    InsightsPeriod.Quarter,
    NOW
  );
}

function kpiValue(
  result: Awaited<ReturnType<typeof insightsService.getDelivery>>,
  key: string
): number | null | undefined {
  return result.kpis.find((stat) => stat.key === key)?.value;
}

function tileState(
  result: Awaited<ReturnType<typeof insightsService.getDelivery>>,
  tileId: string
): InsightsTileAvailabilityState | undefined {
  if (!result.tileAvailability) {
    throw new Error("the Delivery response carried no tileAvailability map");
  }
  return result.tileAvailability[tileId];
}

beforeEach(() => {
  vi.mocked(withDb).mockReset();
  vi.mocked(readDeliveryPullRequestFacts).mockResolvedValue({
    merged: 2,
    closedUnmerged: 0,
    medianSize: 750,
    sized: 2,
    priorMerged: 0,
    prior: null,
  });
  vi.mocked(scheduleUnmeasuredDeliveryResync).mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Delivery KPI values under an unverified population (ISS-8424)", () => {
  it("preserves the legacy KPI values with the unmeasured rollout retired", async () => {
    const result = await getDeliveryWith(UNVERIFIED);

    expect(kpiValue(result, "merged")).toBe(2);
    expect(kpiValue(result, "mergedCount")).toBe(2);
    expect(kpiValue(result, "kloc")).toBe(1.5);
    expect(kpiValue(result, "pr-size")).toBe(750);
    expect(kpiValue(result, "ttm")).not.toBeNull();
  });

  it("reports the SAME KPIs as real numbers once anything is verified", async () => {
    const result = await getDeliveryWith(VERIFIED);

    expect(kpiValue(result, "merged")).toBe(2);
    expect(kpiValue(result, "kloc")).toBe(1.5);
    expect(kpiValue(result, "pr-size")).toBe(750);
    expect(kpiValue(result, "ttm")).not.toBeNull();
  });

  it("keeps session cost measured, because no PR row feeds it", async () => {
    const result = await getDeliveryWith(UNVERIFIED);

    expect(kpiValue(result, "cost")).toBe(412.5);
  });

  it("renders a genuine zero as 0, not as unmeasured", async () => {
    vi.mocked(readDeliveryPullRequestFacts).mockResolvedValue({
      merged: 0,
      sized: 0,
      closedUnmerged: 0,
      medianSize: null,
      priorMerged: 0,
      prior: null,
    });
    const { db } = makeFakeDb({
      mergedPrs: [],
      mergedPrVerificationCensus: NO_LINKED_MERGED_PRS,
      counts: () => 0,
    });
    vi.mocked(withDb).mockImplementation((cb) =>
      Promise.resolve(cb(db as never))
    );

    const result = await insightsService.getDelivery(
      ORG_CTX,
      InsightsPeriod.Quarter,
      NOW
    );

    expect(kpiValue(result, "merged")).toBe(0);
    expect(tileState(result, "kpi:merged")).toBe(
      InsightsTileAvailabilityState.Available
    );
  });
});

describe("Delivery tile availability under an unverified population (ISS-8424)", () => {
  const mergedPrTileIds = [
    "kpi:merged",
    "kpi:kloc",
    "kpi:pr-size",
    "kpi:ttm",
    "kpi:merge-rate",
    "chart:prTrend",
    "chart:prTrend:bar",
    "chart:prTrend:heatmap",
    "chart:klocTrend",
    "chart:klocTrend:bar",
    "chart:klocTrend:heatmap",
    "chart:prByRepo",
    "chart:prByRepo:donut",
    "chart:prByState",
    "chart:prByState:donut",
    "chart:meanTimeToMerge",
    "chart:meanTimeToMerge:donut",
    "chart:branchLifespan",
    "chart:branchLifespan:donut",
  ];

  it("uses the same tile availability with an unverified or verified census", async () => {
    const unverified = await getDeliveryWith(UNVERIFIED);
    const verified = await getDeliveryWith(VERIFIED);
    for (const tileId of mergedPrTileIds) {
      expect(tileState(unverified, tileId)).toBe(tileState(verified, tileId));
    }
  });

  it("marks the same tiles available once anything is verified", async () => {
    const result = await getDeliveryWith(VERIFIED);

    expect(tileState(result, "kpi:merged")).toBe(
      InsightsTileAvailabilityState.Available
    );
    expect(tileState(result, "kpi:kloc")).toBe(
      InsightsTileAvailabilityState.Available
    );
    expect(tileState(result, "chart:prTrend")).toBeUndefined();
    expect(tileState(result, "chart:branchLifespan:donut")).toBeUndefined();
  });

  it("proves the repo chart on a measured population, as the GitHub-truth KPIs are", async () => {
    const result = await getDeliveryWith(VERIFIED);

    expect(tileState(result, "chart:prByRepo")).toBe(
      InsightsTileAvailabilityState.Available
    );
    expect(tileState(result, "chart:prByRepo:donut")).toBe(
      InsightsTileAvailabilityState.Available
    );
    expect(tileState(result, "kpi:merged")).toBe(
      InsightsTileAvailabilityState.Available
    );
  });

  it("leaves the branch-population charts measured — they read no PR row", async () => {
    const result = await getDeliveryWith(UNVERIFIED);

    expect(tileState(result, "chart:branchesWithoutPr")).toBe(
      InsightsTileAvailabilityState.Available
    );
  });
});

describe("the unmeasured-population resync trigger (ISS-8424)", () => {
  it("fires for an org whose population has never been verified", async () => {
    await getDeliveryWith(UNVERIFIED);

    expect(scheduleUnmeasuredDeliveryResync).toHaveBeenCalledWith(ORG);
  });

  it("does not fire once anything is verified", async () => {
    await getDeliveryWith(VERIFIED);

    expect(scheduleUnmeasuredDeliveryResync).not.toHaveBeenCalled();
  });
});
