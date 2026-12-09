import { GitHubPRState as ApiGitHubPRState } from "@repo/api/src/types/github";
import { InsightsPeriod, InsightsScope } from "@repo/api/src/types/insights";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async () =>
  (await import("@/__tests__/support/insights/service.test-db")).databaseMock()
);
vi.mock("./delivery-pull-request-facts", () => ({
  readDeliveryPullRequestFacts: vi.fn(),
}));

import { withDb } from "@repo/database";
import { makeFakeDb, ORG } from "@/__tests__/support/insights/service.test-db";
import { readDeliveryPullRequestFacts } from "./delivery-pull-request-facts";
import { insightsService } from "./service";

const USER = "user-1";
const ORG_CTX = { organizationId: ORG, userId: USER, scope: InsightsScope.Org };
const NOW = new Date("2026-06-09T12:00:00.000Z");
const HOUR = 3_600_000;

beforeEach(() => {
  vi.clearAllMocks();
  mockPullRequestFacts({ medianSize: null });
});

function mockPullRequestFacts(
  facts: Partial<Awaited<ReturnType<typeof readDeliveryPullRequestFacts>>>
): void {
  vi.mocked(readDeliveryPullRequestFacts).mockResolvedValue({
    merged: 0,
    sized: 0,
    closedUnmerged: 0,
    medianSize: null,
    priorMerged: 0,
    prior: null,
    ...facts,
  });
}

describe("insightsService.getDelivery — merged-PR LOC", () => {
  it("publishes the SQL median beside the scan's lines-landed sum and unsized-PR coverage (ISS-11589)", async () => {
    mockPullRequestFacts({ medianSize: 200, merged: 2, sized: 2 });
    const mergedAt = new Date("2026-06-08T00:00:00.000Z");
    const openedAt = new Date(mergedAt.getTime() - 2 * HOUR);
    const { db } = makeFakeDb({
      mergedPrs: [
        {
          mergedAt,
          prState: ApiGitHubPRState.Merged,
          id: "pr-1",
          number: 1,
          githubId: "gh-1",
          additions: 100,
          deletions: 0,
          repositoryId: "r1",
          repositoryFullName: "acme/closedloop-ai",
          branchArtifactId: "b1",
          repository: { name: "closedloop-ai" },
          branchArtifact: { createdAt: openedAt },
        },
        {
          mergedAt,
          prState: ApiGitHubPRState.Merged,
          id: "pr-2",
          number: 2,
          githubId: "gh-2",
          additions: 300,
          deletions: 0,
          repositoryId: "r2",
          repositoryFullName: "acme/web",
          branchArtifactId: "b2",
          repository: { name: "web" },
          branchArtifact: { createdAt: openedAt },
        },
        {
          mergedAt,
          prState: ApiGitHubPRState.Merged,
          id: "pr-3",
          number: 3,
          githubId: "gh-3",
          additions: null,
          deletions: null,
          repositoryId: "r3",
          repositoryFullName: "acme/docs",
          branchArtifactId: "b3",
          repository: { name: "docs" },
          branchArtifact: { createdAt: openedAt },
        },
      ],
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

    const prSize = result.kpis.find((k) => k.key === "pr-size");
    expect(prSize?.value).toBe(200);
    expect(readDeliveryPullRequestFacts).toHaveBeenCalledWith(
      ORG_CTX,
      expect.objectContaining({
        start: expect.any(Date),
        end: expect.any(Date),
      })
    );

    const kloc = result.kpis.find((k) => k.key === "kloc");
    expect(kloc?.value).toBe(0.4);
    const unsized = result.kpis.find((k) => k.key === "mergedPrsWithoutLoc");
    expect(unsized?.value).toBe(1);
    expect(result.kpis.find((k) => k.key === "mergedPrsScanned")?.value).toBe(
      3
    );

    expect(kloc?.sub).toBe(
      "thousand lines landed · sized 2 of 3 deduped merged PRs scanned"
    );
    expect(prSize?.sub).toBe(
      "lines changed · sized 2 of 2 deduped merged PRs scanned"
    );
  });

  it("counts a known-zero PR as sized in the coverage pair (FEA-2988 / PLN-1535 M4)", async () => {
    const mergedAt = new Date("2026-06-08T00:00:00.000Z");
    const openedAt = new Date(mergedAt.getTime() - 2 * HOUR);
    const { db } = makeFakeDb({
      mergedPrs: [
        {
          mergedAt,
          prState: ApiGitHubPRState.Merged,
          id: "pr-0",
          number: 10,
          githubId: "gh-10",
          additions: 0,
          deletions: 0,
          repositoryId: "r0",
          repositoryFullName: "acme/docs",
          branchArtifactId: "b0",
          repository: { name: "docs" },
          branchArtifact: { createdAt: openedAt },
        },
        {
          mergedAt,
          prState: ApiGitHubPRState.Merged,
          id: "pr-1",
          number: 11,
          githubId: "gh-11",
          additions: 100,
          deletions: 0,
          repositoryId: "r1",
          repositoryFullName: "acme/closedloop-ai",
          branchArtifactId: "b1",
          repository: { name: "closedloop-ai" },
          branchArtifact: { createdAt: openedAt },
        },
        {
          mergedAt,
          prState: ApiGitHubPRState.Merged,
          id: "pr-2",
          number: 12,
          githubId: "gh-12",
          additions: 300,
          deletions: 0,
          repositoryId: "r2",
          repositoryFullName: "acme/web",
          branchArtifactId: "b2",
          repository: { name: "web" },
          branchArtifact: { createdAt: openedAt },
        },
      ],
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

    expect(result.kpis.find((k) => k.key === "kloc")?.value).toBe(0.4);
    const unsized = result.kpis.find((k) => k.key === "mergedPrsWithoutLoc");
    expect(unsized?.value).toBe(0);
  });

  it("reports KLOC as unavailable, not zero, when no merged PR is sized (PLN-1535 M4)", async () => {
    mockPullRequestFacts({ medianSize: null, merged: 1, sized: 0 });
    const mergedAt = new Date("2026-06-08T00:00:00.000Z");
    const openedAt = new Date(mergedAt.getTime() - 2 * HOUR);
    const { db } = makeFakeDb({
      mergedPrs: [
        {
          mergedAt,
          prState: ApiGitHubPRState.Merged,
          id: "pr-1",
          number: 1,
          githubId: "gh-1",
          additions: null,
          deletions: null,
          repositoryId: "r1",
          repositoryFullName: "acme/closedloop-ai",
          branchArtifactId: "b1",
          repository: { name: "closedloop-ai" },
          branchArtifact: { createdAt: openedAt },
        },
      ],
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

    expect(result.kpis.find((k) => k.key === "kloc")?.value).toBeNull();
    expect(result.kpis.find((k) => k.key === "mergedKloc")?.value).toBeNull();
    expect(
      result.kpis.find((k) => k.key === "mergedPrsWithoutLoc")?.value
    ).toBe(1);

    expect(result.kpis.find((k) => k.key === "kloc")?.sub).toBe(
      "thousand lines landed · sized 0 of 1 deduped merged PRs scanned"
    );
    expect(result.kpis.find((k) => k.key === "pr-size")?.sub).toBe(
      "lines changed · sized 0 of 1 deduped merged PRs scanned"
    );
  });

  it("leaves both captions unqualified when no merged PR was scanned (ISS-5414)", async () => {
    const { db } = makeFakeDb({ mergedPrs: [], counts: () => 0 });
    vi.mocked(withDb).mockImplementation((cb) =>
      Promise.resolve(cb(db as never))
    );

    const result = await insightsService.getDelivery(
      ORG_CTX,
      InsightsPeriod.Quarter,
      NOW
    );

    expect(result.kpis.find((k) => k.key === "kloc")?.sub).toBe(
      "thousand lines landed"
    );
    expect(result.kpis.find((k) => k.key === "pr-size")?.sub).toBe(
      "lines changed"
    );
    expect(result.kpis.find((k) => k.key === "mergedPrsScanned")?.value).toBe(
      0
    );
  });
});

describe("insightsService.getDelivery — prior-window comparisons (ISS-14528)", () => {
  function installEmptyDb(): void {
    const { db } = makeFakeDb({ counts: () => 0 });
    vi.mocked(withDb).mockImplementation((cb) =>
      Promise.resolve(cb(db as never))
    );
  }

  function delta(
    result: Awaited<ReturnType<typeof insightsService.getDelivery>>,
    key: string
  ) {
    return result.kpis.find((k) => k.key === key)?.deltaPct;
  }

  it("compares merge rate and median PR size when both windows have values", async () => {
    installEmptyDb();
    mockPullRequestFacts({
      merged: 6,
      closedUnmerged: 2,
      medianSize: 90,
      prior: { merged: 4, closedUnmerged: 4, medianSize: 60 },
    });

    const result = await insightsService.getDelivery(
      ORG_CTX,
      InsightsPeriod.Month,
      NOW
    );

    expect(delta(result, "merge-rate")).toBe(50);
    expect(delta(result, "pr-size")).toBe(50);
  });

  it("withholds both when the prior window has no decided or sized pull request", async () => {
    installEmptyDb();
    mockPullRequestFacts({
      merged: 6,
      closedUnmerged: 2,
      medianSize: 90,
      prior: { merged: 0, closedUnmerged: 0, medianSize: null },
    });

    const result = await insightsService.getDelivery(
      ORG_CTX,
      InsightsPeriod.Month,
      NOW
    );

    expect(delta(result, "merge-rate")).toBeNull();
    expect(delta(result, "pr-size")).toBeNull();
  });

  it("withholds both when the range has no prior window", async () => {
    installEmptyDb();
    mockPullRequestFacts({ merged: 6, closedUnmerged: 2, medianSize: 90 });

    const result = await insightsService.getDelivery(
      ORG_CTX,
      InsightsPeriod.Month,
      NOW
    );

    expect(delta(result, "merge-rate")).toBeNull();
    expect(delta(result, "pr-size")).toBeNull();
  });
});
