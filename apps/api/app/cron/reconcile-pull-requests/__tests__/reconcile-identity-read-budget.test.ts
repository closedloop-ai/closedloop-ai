import { GitHubCredentialKind } from "@repo/api/src/types/github";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/database")>()),
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
}));

vi.mock("@repo/github", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/github")>()),
  queryBundledPullRequestsWithProviderResult: vi.fn(),
}));

vi.mock("@/lib/github/github-sync-client-pool", () => ({
  getGitHubSyncClient: vi.fn(),
}));

vi.mock("@/lib/github/github-repo-sync-state", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/lib/github/github-repo-sync-state")
  >()),
  classifyRepoSyncTier: vi.fn(),
}));

vi.mock("@/lib/github/installation-repository-lookup", () => ({
  findInstallationRepositoryId: vi.fn(),
}));

vi.mock("@repo/observability/error", () => ({
  parseError: (error: unknown) =>
    error instanceof Error ? error.message : String(error),
}));

vi.mock("@repo/observability/log", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("@/app/branches/github-projection-writer", () => ({
  buildPullRequestDetailUpdate: vi.fn(() => ({ __detailUpdate: true })),
}));

vi.mock("@/app/branches/pull-request-authority-producer", () => ({
  persistPullRequestProviderFailure: vi.fn(() => Promise.resolve(false)),
}));

vi.mock(
  "@/app/branches/pull-request-head-authority",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/app/branches/pull-request-head-authority")
    >()),
    persistPullRequestHeadRepositoryAuthority: vi.fn(() =>
      Promise.resolve(true)
    ),
  })
);

import type { GitHubReadModelPullRequest } from "@repo/api/src/types/github-read-model";
import { withDb } from "@repo/database";
import {
  GitHubProviderResultStatus,
  queryBundledPullRequestsWithProviderResult,
} from "@repo/github";
import {
  INPUT,
  makeClient,
  NOW,
  readModelPr,
} from "@/__tests__/support/cron/reconcile-pull-requests/repo-reconciler.test-fixtures";
import { getGitHubSyncClient } from "@/lib/github/github-sync-client-pool";
import { findInstallationRepositoryId } from "@/lib/github/installation-repository-lookup";
import {
  resolveReconcileTargets,
  writeReconciledPullRequest,
} from "../reconcile-projection-write";
import { reconcileRepo } from "../repo-reconciler";

const mockWithDb = withDb as unknown as ReturnType<typeof vi.fn> & {
  tx: ReturnType<typeof vi.fn>;
};
const mockGetClient = getGitHubSyncClient as unknown as ReturnType<
  typeof vi.fn
>;
const mockQuery =
  queryBundledPullRequestsWithProviderResult as unknown as ReturnType<
    typeof vi.fn
  >;
const mockFindInstallationRepositoryId =
  findInstallationRepositoryId as unknown as ReturnType<typeof vi.fn>;

const DRAINING_INPUT = { ...INPUT, watermark: null };

function installDbCounters(rowsForNumbers: number[]) {
  const counts = { findMany: 0, perRow: 0, withDbCalls: 0 };
  const client = {
    pullRequestDetail: {
      findMany: (args: { where?: { number?: { in?: number[] } } }) => {
        if (args?.where?.number?.in) {
          counts.findMany += 1;
          return Promise.resolve(
            args.where.number.in
              .filter((n) => rowsForNumbers.includes(n))
              .map((n) => ({
                id: `detail-${n}`,
                number: n,
                branchArtifact: { branch: { branchName: `feature-${n}` } },
              }))
          );
        }
        return Promise.resolve([]);
      },
      findUnique: () => {
        counts.perRow += 1;
        return Promise.resolve({ id: "detail-1" });
      },
      findFirst: () => {
        counts.perRow += 1;
        return Promise.resolve({ id: "detail-1" });
      },
      updateManyAndReturn: () => Promise.resolve([{ branchArtifactId: null }]),
    },
    $queryRaw: () => Promise.resolve([]),
    gitHubRepoSyncState: {
      updateMany: () => Promise.resolve({ count: 1 }),
    },
  };
  mockWithDb.mockImplementation((fn: (db: unknown) => unknown) => {
    counts.withDbCalls += 1;
    return fn(client);
  });
  mockWithDb.tx.mockImplementation((fn: (db: unknown) => unknown) =>
    fn(client)
  );
  return counts;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockFindInstallationRepositoryId.mockResolvedValue(null);
  mockGetClient.mockResolvedValue({
    ok: true,
    value: makeClient(GitHubCredentialKind.Installation),
  });
});

async function reconcilePageOf(size: number) {
  const numbers = Array.from({ length: size }, (_, index) => index + 1);
  const counts = installDbCounters(numbers);
  mockQuery.mockResolvedValue({
    status: GitHubProviderResultStatus.Success,
    value: {
      pullRequests: numbers.map((number) =>
        readModelPr({ number, updatedAt: "2026-09-01T00:00:00Z" })
      ),
      truncated: false,
      nextCursor: null,
    },
  });
  const outcome = await reconcileRepo(DRAINING_INPUT, { now: NOW });
  return { counts, outcome };
}

describe("ISS-8919 reconcile identity-read budget", () => {
  it("issues no per-PR identity read when writing a whole page", async () => {
    const { counts, outcome } = await reconcilePageOf(25);

    expect(outcome.writtenCount).toBe(25);
    expect(counts.findMany).toBe(1);
    expect(counts.perRow).toBe(0);
  });

  it("keeps the identity read count flat as the page grows", async () => {
    const small = await reconcilePageOf(5);
    const large = await reconcilePageOf(25);

    expect(small.outcome.writtenCount).toBe(5);
    expect(large.outcome.writtenCount).toBe(25);
    expect(large.counts.findMany).toBe(small.counts.findMany);
    expect(large.counts.perRow).toBe(small.counts.perRow);
  });

  it("does not open more connections per additional PR than the writes need", async () => {
    const small = await reconcilePageOf(5);
    const large = await reconcilePageOf(25);

    expect(small.outcome.writtenCount).toBe(5);
    expect(large.outcome.writtenCount).toBe(25);
    expect(
      large.counts.withDbCalls - small.counts.withDbCalls
    ).toBeLessThanOrEqual(40);
  });
});

describe("resolveReconcileTargets", () => {
  const CONTEXT = {
    organizationId: "org-1",
    repositoryId: null,
    repositoryFullName: "acme/widgets",
  };

  function installRows(rows: { id: string; number: number }[]) {
    const findMany = vi.fn((_args: { where: { number: { in: number[] } } }) =>
      Promise.resolve(
        rows.map((row) => ({
          ...row,
          branchArtifact: { branch: { branchName: "feature-x" } },
        }))
      )
    );
    mockWithDb.mockImplementation((fn: (db: unknown) => unknown) =>
      fn({ pullRequestDetail: { findMany } })
    );
    return findMany;
  }

  it("reads once and asks for each number only once", async () => {
    const findMany = installRows([{ id: "detail-7", number: 7 }]);

    await resolveReconcileTargets([7, 7, 8, 7], CONTEXT);

    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ number: { in: [7, 8] } }),
      })
    );
  });

  it("takes the lowest id when a number resolves to more than one row", async () => {
    installRows([
      { id: "detail-a", number: 7 },
      { id: "detail-b", number: 7 },
    ]);

    const resolved = await resolveReconcileTargets([7], CONTEXT);

    expect(resolved.get(7)?.id).toBe("detail-a");
  });

  it("omits a number with no tracked row rather than inventing one", async () => {
    installRows([{ id: "detail-7", number: 7 }]);

    const resolved = await resolveReconcileTargets([7, 9], CONTEXT);

    expect(resolved.has(9)).toBe(false);
    expect(resolved.size).toBe(1);
  });

  it("touches no connection when asked for nothing", async () => {
    installRows([]);

    const resolved = await resolveReconcileTargets([], CONTEXT);

    expect(resolved.size).toBe(0);
    expect(mockWithDb).not.toHaveBeenCalled();
  });
});

describe("writeReconciledPullRequest with a supplied identity map", () => {
  it("skips a PR the map does not name, without falling back to a read", async () => {
    const findMany = vi.fn(() => Promise.resolve([]));
    const findUnique = vi.fn();
    const findFirst = vi.fn();
    const updateMany = vi.fn(() => Promise.resolve({ count: 1 }));
    mockWithDb.mockImplementation((fn: (db: unknown) => unknown) =>
      fn({
        pullRequestDetail: { findMany, findUnique, findFirst, updateMany },
      })
    );

    const wrote = await writeReconciledPullRequest(
      readModelPr({
        number: 8,
        updatedAt: "2026-09-01T00:00:00Z",
      }) as GitHubReadModelPullRequest,
      {
        organizationId: "org-1",
        repositoryId: null,
        repositoryFullName: "acme/widgets",
        credentialKind: GitHubCredentialKind.Installation,
        credentialOwnerId: null,
        now: NOW,
        detailTargets: new Map([
          [
            7,
            {
              id: "detail-7",
              filedBranch: null,
              number: 7,
              branchArtifactId: null,
              githubUpdatedAt: null,
            },
          ],
        ]),
      }
    );

    expect(wrote).toBe(false);
    expect(updateMany).not.toHaveBeenCalled();
    expect(findMany).not.toHaveBeenCalled();
    expect(findUnique).not.toHaveBeenCalled();
    expect(findFirst).not.toHaveBeenCalled();
  });
});
