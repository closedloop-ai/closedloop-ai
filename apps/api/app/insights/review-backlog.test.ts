import { GitHubPRState } from "@repo/api/src/types/github";
import { InsightsScope } from "@repo/api/src/types/insights";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", () => ({
  withDb: vi.fn(),
  ChecksStatus: {
    UNKNOWN: "UNKNOWN",
    PENDING: "PENDING",
    PASSING: "PASSING",
    FAILING: "FAILING",
  },
  GitHubPRState: {
    CLOSED: GitHubPRState.Closed,
    MERGED: GitHubPRState.Merged,
    OPEN: GitHubPRState.Open,
  },
  GitHubInstallationStatus: {
    ACTIVE: "ACTIVE",
    PENDING_CLAIM: "PENDING_CLAIM",
    SUSPENDED: "SUSPENDED",
    UNINSTALLED: "UNINSTALLED",
  },
  ReviewDecision: {
    APPROVED: "APPROVED",
    CHANGES_REQUESTED: "CHANGES_REQUESTED",
    COMMENTED: "COMMENTED",
    DISMISSED: "DISMISSED",
  },
  Prisma: {
    sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({
      strings: Array.from(strings),
      values,
    }),
    join: (items: unknown[], separator = ",") => ({
      strings: items
        .map((_, index) => (index === 0 ? "" : separator))
        .concat(""),
      values: items,
    }),
  },
}));

import { withDb } from "@repo/database";
import { fetchReviewQueue } from "./review-backlog";
import type { InsightsScopeContext } from "./service/scope";

const ORG = "org-1";
const ORG_CTX: InsightsScopeContext = {
  organizationId: ORG,
  userId: "user-1",
  scope: InsightsScope.Org,
};

type GroupRow = {
  reviewDecision: string | null;
  prState: GitHubPRState;
  _count: { _all: number };
};

function runReviewQueue(rows: GroupRow[]) {
  const groupByArgs: { by?: unknown; where?: Record<string, unknown> }[] = [];
  const db = {
    pullRequestDetail: {
      groupBy: (a: { by?: unknown; where?: Record<string, unknown> }) => {
        groupByArgs.push(a);
        return Promise.resolve(rows);
      },
    },
  };
  vi.mocked(withDb).mockImplementation((cb) =>
    Promise.resolve(cb(db as never))
  );
  return { groupByArgs, run: () => fetchReviewQueue(ORG_CTX) };
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("fetchReviewQueue (ISS-4629)", () => {
  it("derives the chart buckets and the backlog KPI from ONE groupBy snapshot", async () => {
    const openAwaiting = 2;
    const closedNullDecision = 3;
    const openApproved = 4;
    const { groupByArgs, run } = runReviewQueue([
      {
        reviewDecision: null,
        prState: GitHubPRState.Open,
        _count: { _all: openAwaiting },
      },
      {
        reviewDecision: null,
        prState: GitHubPRState.Closed,
        _count: { _all: closedNullDecision },
      },
      {
        reviewDecision: "APPROVED",
        prState: GitHubPRState.Open,
        _count: { _all: openApproved },
      },
    ]);

    const { buckets, backlog } = await run();

    expect(backlog).toBe(openAwaiting);

    const pending = buckets.find((b) => b.key === "PENDING");
    expect(pending?.value).toBe(openAwaiting + closedNullDecision);
    expect(backlog).toBeLessThanOrEqual(pending?.value ?? 0);

    expect(buckets.find((b) => b.key === "APPROVED")?.value).toBe(openApproved);

    expect(vi.mocked(withDb).mock.calls.length).toBe(1);
    expect(groupByArgs).toHaveLength(1);
    expect(groupByArgs[0]?.by).toEqual(["reviewDecision", "prState"]);
  });

  it("emits buckets in the declared decision order, whatever order the rows arrive in", async () => {
    const { run } = runReviewQueue([
      {
        reviewDecision: "DISMISSED",
        prState: GitHubPRState.Closed,
        _count: { _all: 1 },
      },
      {
        reviewDecision: "COMMENTED",
        prState: GitHubPRState.Open,
        _count: { _all: 2 },
      },
      {
        reviewDecision: "CHANGES_REQUESTED",
        prState: GitHubPRState.Open,
        _count: { _all: 3 },
      },
      {
        reviewDecision: "APPROVED",
        prState: GitHubPRState.Open,
        _count: { _all: 4 },
      },
      {
        reviewDecision: null,
        prState: GitHubPRState.Open,
        _count: { _all: 5 },
      },
    ]);

    const { buckets } = await run();

    expect(buckets.map((bucket) => bucket.key)).toEqual([
      "PENDING",
      "APPROVED",
      "CHANGES_REQUESTED",
      "COMMENTED",
      "DISMISSED",
    ]);
    expect(buckets.map((bucket) => bucket.value)).toEqual([5, 4, 3, 2, 1]);
  });

  it("omits a decision with no rows rather than emitting a zero bar", async () => {
    const { run } = runReviewQueue([
      {
        reviewDecision: "COMMENTED",
        prState: GitHubPRState.Open,
        _count: { _all: 2 },
      },
    ]);

    const { buckets } = await run();

    expect(buckets.map((bucket) => bucket.key)).toEqual(["COMMENTED"]);
  });

  it("scopes the query to the org, drops MERGED, and excludes stale merged rows via mergedAt: null", async () => {
    const { groupByArgs, run } = runReviewQueue([]);
    await run();

    const where = groupByArgs[0]?.where ?? {};
    expect(where.organizationId).toBe(ORG);
    expect(where.prState).toEqual({ not: GitHubPRState.Merged });
    expect(where.mergedAt).toBeNull();
    expect(where.branchArtifact).toBeDefined();
  });
});
