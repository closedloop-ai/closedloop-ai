import { GitHubCredentialKind } from "@repo/api/src/types/github";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/database")>()),
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
}));

vi.mock("@repo/github", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/github")>()),
  queryBundledPullRequestsWithProviderResult: vi.fn(),
  queryPullRequestsByNumberWithProviderResult: vi.fn(),
}));

vi.mock("@/lib/github/github-sync-client-pool", () => ({
  getGitHubSyncClient: vi.fn(),
}));

vi.mock("../reconcile-projection-write", () => ({
  resolveReconcileTargets: vi.fn().mockResolvedValue(new Map()),
  writeReconciledPullRequest: vi.fn(),
  writeReconciledPullRequestFailures: vi.fn().mockResolvedValue(0),
}));

vi.mock("@repo/api/src/types/branch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/api/src/types/branch")>()),
  normalizeRepoFullName: (value: string) => value.trim().toLowerCase(),
}));

vi.mock("../targeted-reconciler", () => ({
  TargetedReconcileStatus: {
    Success: "success",
    FetchFailed: "fetch_failed",
  },
  reconcileTargetedSessionLinkedPullRequests: vi.fn().mockResolvedValue({
    status: "success",
    observations: [],
    providerRead: true,
    writtenCount: 0,
    newestUpdatedAt: null,
    targetNumbers: [],
    missingNumbers: [],
  }),
}));

vi.mock("../delivery-coverage-metrics", () => ({
  reportGitHubDeliveryCoverageTick: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/github/installation-repository-lookup", () => ({
  findInstallationRepositoryId: vi.fn(),
}));

import { GitHubBundledPullRequestsStopReason } from "@repo/api/src/types/github-read-model";
import { withDb } from "@repo/database";
import {
  GitHubProviderResultStatus,
  queryBundledPullRequestsWithProviderResult,
  queryPullRequestsByNumberWithProviderResult,
} from "@repo/github";
import {
  dbState,
  INPUT,
  makeClient,
  makeDb,
  NOW,
  readModelPr,
  resetReconcileDbState,
  WATERMARK,
} from "@/__tests__/support/cron/reconcile-pull-requests/repo-reconciler.test-fixtures";
import { getGitHubSyncClient } from "@/lib/github/github-sync-client-pool";
import { findInstallationRepositoryId } from "@/lib/github/installation-repository-lookup";
import {
  writeReconciledPullRequest,
  writeReconciledPullRequestFailures,
} from "../reconcile-projection-write";
import { ReconcileRepoStatus } from "../repo-reconcile-status";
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
const mockByNumberQuery =
  queryPullRequestsByNumberWithProviderResult as unknown as ReturnType<
    typeof vi.fn
  >;
const mockWrite = writeReconciledPullRequest as unknown as ReturnType<
  typeof vi.fn
>;
const mockWriteFailures =
  writeReconciledPullRequestFailures as unknown as ReturnType<typeof vi.fn>;

let fetchOpts: Record<string, unknown> | null = null;
let byNumberRequests: number[][] = [];

beforeEach(() => {
  vi.clearAllMocks();
  resetReconcileDbState();
  fetchOpts = null;
  byNumberRequests = [];
  (
    findInstallationRepositoryId as unknown as ReturnType<typeof vi.fn>
  ).mockResolvedValue(null);
  const db = makeDb();
  mockWithDb.mockImplementation((fn: (client: unknown) => unknown) => fn(db));
  mockWithDb.tx.mockImplementation((fn: (client: unknown) => unknown) =>
    fn(db)
  );
  mockWrite.mockResolvedValue(true);
  wireSelfHealFetch([]);
});

function lastSyncData(): Record<string, unknown> {
  return dbState.syncStateUpdates.at(-1)?.data ?? {};
}

function wireSuccess(
  prs: ReturnType<typeof readModelPr>[],
  page: {
    truncated?: boolean;
    nextCursor?: string | null;
    stopReason?: GitHubBundledPullRequestsStopReason;
  } = {}
) {
  const client = makeClient(GitHubCredentialKind.Installation);
  mockGetClient.mockResolvedValue({ ok: true, value: client });
  mockQuery.mockImplementation(
    (
      _octokit: unknown,
      _owner: string,
      _repo: string,
      _numbers: number[],
      opts: Record<string, unknown>
    ) => {
      fetchOpts = opts;
      return Promise.resolve({
        status: GitHubProviderResultStatus.Success,
        value: {
          pullRequests: prs,
          truncated: page.truncated ?? false,
          nextCursor: page.nextCursor ?? null,
          ...(page.stopReason ? { stopReason: page.stopReason } : {}),
        },
      });
    }
  );
  return client;
}

function wireSelfHealFetch(prs: ReturnType<typeof readModelPr>[]) {
  mockByNumberQuery.mockImplementation(
    (
      _octokit: unknown,
      _owner: string,
      _repo: string,
      numbers: number[],
      observer?: (o: unknown) => void
    ) => {
      byNumberRequests.push([...numbers]);
      observer?.({
        page: 0,
        itemCount: prs.length,
        rateLimit: {
          cost: 1,
          remaining: 4990,
          resetAt: "2026-08-03T13:00:00Z",
          state: "available",
        },
      });
      return Promise.resolve({
        status: GitHubProviderResultStatus.Success,
        value: { pullRequests: prs, truncated: false, nextCursor: null },
      });
    }
  );
}

describe("reconcileRepo — read scoping (ISS-7892)", () => {
  it("carries the stored watermark into the window read as a paging stop", async () => {
    wireSuccess([
      readModelPr({ number: 9, updatedAt: "2026-08-02T10:00:00Z" }),
    ]);

    await reconcileRepo(INPUT, { now: NOW });

    expect(fetchOpts?.stopAtUpdatedAt).toBe(WATERMARK.toISOString());
  });

  it("omits the paging stop while draining, whose pages are older on purpose", async () => {
    wireSuccess([
      readModelPr({ number: 3, updatedAt: "2026-07-10T00:00:00Z" }),
    ]);

    await reconcileRepo({ ...INPUT, cursor: "cursor-page-2" }, { now: NOW });

    expect(fetchOpts?.stopAtUpdatedAt).toBeUndefined();
  });

  it("persists no continuation after a watermark-stopped read, so the next tick rescans from the newest PR", async () => {
    wireSuccess(
      [
        readModelPr({ number: 9, updatedAt: "2026-08-02T10:00:00Z" }),
        readModelPr({ number: 3, updatedAt: "2026-07-20T00:00:00Z" }),
      ],
      { truncated: true, nextCursor: "cursor-page-2" }
    );

    await reconcileRepo(INPUT, { now: NOW });

    expect(lastSyncData().cursor).toBeNull();
  });

  it("asks for no status-check rollup and no target numbers in the window read", async () => {
    dbState.selfHealRows = [{ number: 3 }];
    wireSuccess([
      readModelPr({ number: 9, updatedAt: "2026-08-02T10:00:00Z" }),
    ]);

    await reconcileRepo(INPUT, { now: NOW });

    expect(fetchOpts?.includeStatusCheckRollup).toBe(false);
    expect(fetchOpts?.targetNumbers).toBeUndefined();
    expect(mockQuery.mock.calls[0][3]).toEqual([]);
  });

  it("self-heals a terminal watermark-old PR that is missing LOC", async () => {
    dbState.selfHealRows = [{ number: 3 }];
    wireSuccess([]);
    wireSelfHealFetch([
      readModelPr({ number: 3, updatedAt: "2026-07-20T00:00:00Z" }),
    ]);

    await reconcileRepo(INPUT, { now: NOW });

    expect(byNumberRequests).toEqual([[3]]);
    expect(mockWrite).toHaveBeenCalledTimes(1);
    expect(mockWrite.mock.calls[0][0]).toMatchObject({
      number: 3,
      additions: 10,
      deletions: 2,
      changedFiles: 1,
    });
  });

  it("debounces a self-heal target the by-number read returned nothing for", async () => {
    dbState.selfHealRows = [{ number: 3 }];
    wireSuccess([
      readModelPr({ number: 9, updatedAt: "2026-08-02T10:00:00Z" }),
    ]);
    wireSelfHealFetch([]);

    await reconcileRepo(INPUT, { now: NOW });

    expect(byNumberRequests).toEqual([[3]]);
    expect(dbState.debounceCalls).toContainEqual(
      expect.objectContaining({ number: { in: [3] } })
    );
  });

  it("does not touch the provider by number when nothing needs self-healing", async () => {
    dbState.selfHealRows = [];
    wireSuccess([
      readModelPr({ number: 9, updatedAt: "2026-08-02T10:00:00Z" }),
    ]);

    await reconcileRepo(INPUT, { now: NOW });

    expect(mockByNumberQuery).not.toHaveBeenCalled();
    expect(dbState.debounceCalls).toHaveLength(0);
  });

  it("keeps the repo swept and records the failure when only the self-heal read fails", async () => {
    dbState.selfHealRows = [{ number: 3 }];
    wireSuccess([
      readModelPr({ number: 9, updatedAt: "2026-08-02T10:00:00Z" }),
    ]);
    mockByNumberQuery.mockResolvedValue({
      status: GitHubProviderResultStatus.ProviderUnavailable,
    });

    const result = await reconcileRepo(INPUT, { now: NOW });

    expect(result.status).toBe(ReconcileRepoStatus.Swept);
    expect(
      dbState.syncStateUpdates.map(
        (update) => update.data.consecutiveFailureCount
      )
    ).not.toContain(1);
    expect(lastSyncData().watermark).toEqual(new Date("2026-08-02T10:00:00Z"));
    expect(mockWriteFailures).toHaveBeenCalledWith(
      expect.objectContaining({ pullRequestNumbers: [3] })
    );
    expect(dbState.debounceCalls).toHaveLength(0);
  });

  it("advances the watermark from the window read only, never from a self-heal row", async () => {
    dbState.selfHealRows = [{ number: 3 }];
    wireSuccess([
      readModelPr({ number: 9, updatedAt: "2026-08-02T10:00:00Z" }),
    ]);
    wireSelfHealFetch([
      readModelPr({ number: 3, updatedAt: "2026-08-02T23:00:00Z" }),
    ]);

    await reconcileRepo(INPUT, { now: NOW });

    expect(lastSyncData().watermark).toEqual(new Date("2026-08-02T10:00:00Z"));
  });

  it("settles a self-heal target the window already returned without reading it again", async () => {
    dbState.selfHealRows = [{ number: 9 }, { number: 41 }];
    wireSuccess([
      readModelPr({ number: 9, updatedAt: "2026-08-02T10:00:00Z" }),
    ]);
    wireSelfHealFetch([
      readModelPr({ number: 41, updatedAt: "2026-07-01T00:00:00Z" }),
    ]);

    const result = await reconcileRepo(INPUT, { now: NOW });

    expect(byNumberRequests).toEqual([[41]]);
    expect(mockWrite).toHaveBeenCalledTimes(2);
    expect(result.writtenCount).toBe(2);
  });

  it("writes a window-returned self-heal target even when it is older than the watermark", async () => {
    dbState.selfHealRows = [{ number: 7 }];
    wireSuccess([
      readModelPr({ number: 7, updatedAt: "2026-07-01T00:00:00Z" }),
    ]);

    const result = await reconcileRepo(INPUT, { now: NOW });

    expect(byNumberRequests).toEqual([]);
    expect(mockWrite).toHaveBeenCalledTimes(1);
    expect(result.writtenCount).toBe(1);
    expect(dbState.debounceCalls).toContainEqual(
      expect.objectContaining({ number: { in: [7] } })
    );
  });

  it.each([
    GitHubBundledPullRequestsStopReason.BudgetLow,
    GitHubBundledPullRequestsStopReason.ProviderRateLimit,
  ])(
    "skips the self-heal read when the window stopped on %s",
    async (stopReason) => {
      dbState.selfHealRows = [{ number: 41 }];
      wireSuccess([], { stopReason });

      const result = await reconcileRepo(INPUT, { now: NOW });

      expect(byNumberRequests).toEqual([]);
      expect(dbState.debounceCalls).toEqual([]);
      expect(result.writtenCount).toBe(0);
    }
  );

  it("still runs the self-heal read when the window stopped for an ordinary reason", async () => {
    dbState.selfHealRows = [{ number: 41 }];
    wireSuccess([], {
      stopReason: GitHubBundledPullRequestsStopReason.WatermarkReached,
    });
    wireSelfHealFetch([
      readModelPr({ number: 41, updatedAt: "2026-07-01T00:00:00Z" }),
    ]);

    await reconcileRepo(INPUT, { now: NOW });

    expect(byNumberRequests).toEqual([[41]]);
  });
});
