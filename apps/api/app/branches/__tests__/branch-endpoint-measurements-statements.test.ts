import { BranchViewCheckKind } from "@repo/api/src/types/branch-check-projection";
import { ChecksStatus } from "@repo/api/src/types/branch-checks";
import { BranchViewChecksProviderState } from "@repo/api/src/types/branch-view";
import { GitHubPRState } from "@repo/api/src/types/github-status";
import { ArtifactType } from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";

const HEAD_SHA = "a".repeat(40);
const ORG_ID = "org-1";
const REPOSITORY_ID = "11111111-1111-4111-8111-111111111111";

const mocks = vi.hoisted(() => ({
  statements: [] as string[],
  withDb: Object.assign(vi.fn(), {
    tx: vi.fn(),
    inTransaction: vi.fn(() => false),
  }),
}));

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/database")>()),
  withDb: mocks.withDb,
}));

import {
  type BranchMeasurementEndpoint,
  readBranchEndpointMeasurements,
} from "../branch-endpoint-measurements";

function statement<T>(name: string, result: (args: unknown) => T) {
  return vi.fn((args: unknown) => {
    mocks.statements.push(name);
    return Promise.resolve(result(args));
  });
}

function endpoint(
  index: number,
  overrides: Partial<BranchMeasurementEndpoint["branch"]> = {}
): BranchMeasurementEndpoint {
  return {
    id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    organizationId: ORG_ID,
    type: ArtifactType.BRANCH,
    branch: {
      repositoryId: REPOSITORY_ID,
      repositoryFullName: "acme/app",
      headSha: HEAD_SHA,
      fileCacheHeadSha: HEAD_SHA,
      fileCacheCapped: false,
      checksDetailHeadSha: HEAD_SHA,
      checksDetailTotalCount: 300,
      checksDetailTruncated: false,
      checksDetailProviderState: BranchViewChecksProviderState.Available,
      checksDetailUnavailableReason: null,
      checksDetailUpdatedAt: new Date("2026-11-01T00:00:00Z"),
      ...overrides,
    },
  };
}

function pullRequestFor(branchArtifactId: string) {
  return {
    id: `pr-${branchArtifactId}`,
    branchArtifactId,
    repositoryId: null,
    repositoryFullName: "acme/app",
    isCurrent: true,
    fetchMechanism: null,
    githubId: null,
    number: 7,
    title: "PR",
    htmlUrl: null,
    prState: GitHubPRState.Open,
    isDraft: false,
    additions: 1,
    deletions: 1,
    changedFiles: 1,
    reviewDecision: null,
    githubCreatedAt: null,
    closedAt: null,
    mergedAt: null,
    lastVerifiedAt: new Date("2026-11-01T00:00:00Z"),
    lastRefreshAttemptAt: null,
    headRefOid: HEAD_SHA,
    headRefName: "feat",
    headRepositoryFullName: "acme/app",
    authorLogin: null,
    repository: null,
  };
}

const forbidden = () => {
  throw new Error("re-read a row the links read already loaded");
};

beforeEach(() => {
  mocks.statements = [];
  const db = {
    artifact: { findMany: vi.fn(forbidden) },
    branchDetail: { findMany: vi.fn(forbidden) },
    branchStatusCheck: { findMany: vi.fn(forbidden) },
    branchFileChange: { groupBy: statement("fileTotals", () => []) },
    pullRequestDetail: {
      findMany: statement("pullRequests", (args) => {
        const ids = (args as { where: { branchArtifactId: { in: string[] } } })
          .where.branchArtifactId.in;
        return ids.map(pullRequestFor);
      }),
    },
    gitHubInstallationRepository: {
      findMany: statement("repositories", () => []),
    },
    $queryRaw: statement("checkCounts", (args) => {
      const ids = (args as { values: unknown[] }).values.filter(
        (value): value is string =>
          typeof value === "string" && value.startsWith("00000000-")
      );
      const windowRow = {
        status: "COMPLETED",
        kind: BranchViewCheckKind.CheckRun,
        hasProviderKey: true,
        windowRows: 201,
        headRows: 201,
      };
      return ids.flatMap((branchArtifactId) => [
        {
          ...windowRow,
          branchArtifactId,
          conclusion: "SUCCESS",
          folded: true,
          count: 199,
        },
        {
          ...windowRow,
          branchArtifactId,
          conclusion: "FAILURE",
          folded: true,
          count: 1,
        },
        {
          ...windowRow,
          branchArtifactId,
          conclusion: "SUCCESS",
          folded: false,
          count: 1,
        },
      ]);
    }),
  };
  mocks.withDb.mockImplementation((cb: (client: typeof db) => unknown) =>
    cb(db)
  );
});

describe("readBranchEndpointMeasurements statement count", () => {
  it("issues four statements per id chunk, independent of branch and check row counts", async () => {
    const one = await readBranchEndpointMeasurements(ORG_ID, [endpoint(1)]);
    const oneStatements = mocks.statements.length;
    mocks.statements = [];
    const fifty = await readBranchEndpointMeasurements(
      ORG_ID,
      Array.from({ length: 50 }, (_, index) => endpoint(index))
    );

    expect(oneStatements).toBe(4);
    expect(mocks.statements).toHaveLength(4);
    expect([...mocks.statements].sort()).toEqual([
      "checkCounts",
      "fileTotals",
      "pullRequests",
      "repositories",
    ]);
    expect(one.get(endpoint(1).id)?.checksStatus).toBe(ChecksStatus.Failing);
    expect(fifty.size).toBe(50);
  });

  it("adds one chunk's statements past the chunk size", async () => {
    await readBranchEndpointMeasurements(
      ORG_ID,
      Array.from({ length: 51 }, (_, index) => endpoint(index))
    );

    expect(mocks.statements).toHaveLength(8);
  });

  it("reports a population past the Branch detail's row window as unmeasured for a pass", async () => {
    const measured = await readBranchEndpointMeasurements(ORG_ID, [
      endpoint(1),
    ]);

    expect(measured.get(endpoint(1).id)).toMatchObject({
      checksStatus: ChecksStatus.Failing,
      checksPassed: null,
      checksTotal: 300,
    });
  });

  it("skips the repository statement when no branch names a repository", async () => {
    await readBranchEndpointMeasurements(ORG_ID, [
      endpoint(1, { repositoryId: null }),
    ]);

    expect([...mocks.statements].sort()).toEqual([
      "checkCounts",
      "fileTotals",
      "pullRequests",
    ]);
  });

  it("measures only the caller's org's branch endpoints", async () => {
    const measured = await readBranchEndpointMeasurements(ORG_ID, [
      endpoint(1),
      { ...endpoint(2), organizationId: "org-2" },
      { ...endpoint(3), type: ArtifactType.DOCUMENT },
    ]);

    expect([...measured.keys()]).toEqual([endpoint(1).id]);
  });
});
