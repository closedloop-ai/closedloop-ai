import type { GitHubSyncRequest } from "@repo/database";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  depth: 0,
  db: {
    gitHubInstallationRepository: { findFirst: vi.fn() },
    gitHubSyncRequest: { updateMany: vi.fn(), createMany: vi.fn() },
    gitHubIssueSyncRepository: { updateMany: vi.fn() },
  },
  queue: {
    claim: vi.fn(),
    settle: vi.fn(),
    reschedule: vi.fn(),
    release: vi.fn(),
    completeAttempt: vi.fn(),
    runAttempt: vi.fn(),
  },
  attempt: null as GitHubSyncAttempt | null,
  acquire: vi.fn(),
  read: vi.fn(),
  page: vi.fn(),
  import: vi.fn(),
  effect: vi.fn(),
  projectState: { refresh: vi.fn(), refreshRepository: vi.fn() },
}));
vi.mock("@repo/database", async (original) => ({
  ...(await original<object>()),
  withDb: Object.assign((fn: (db: typeof h.db) => unknown) => fn(h.db), {
    tx: async (fn: (db: typeof h.db) => unknown) => {
      h.depth += 1;
      try {
        return await fn(h.db);
      } finally {
        h.depth -= 1;
      }
    },
  }),
}));
vi.mock("./request-queue", () => ({ githubSyncRequestQueue: h.queue }));
vi.mock("@/lib/github/installation-client", () => ({
  acquireInstallationClient: h.acquire,
}));
vi.mock("@repo/github/issues", async (original) => ({
  ...(await original<object>()),
  readRepositoryIssue: h.read,
  readRepositoryIssuePage: h.page,
}));
vi.mock("./import-issue", () => ({ importGitHubIssue: h.import }));
vi.mock("./issue-state-projection-service", () => ({
  githubIssueStateProjectionService: h.projectState,
}));

import type { GitHubSyncAttempt } from "./request-queue";
import {
  GitHubSyncRequestReason,
  isPendingReason,
} from "./sync-request-reasons";
import { GitHubSyncWorkKind } from "./work-kind";
import { githubIssueSyncWorker } from "./worker";

const org = "01900000-0000-7000-8000-000000000001";
const repositoryId = "01900000-0000-7000-8000-000000000002";
function claim(
  kind: GitHubSyncWorkKind = GitHubSyncWorkKind.Repository
): GitHubSyncRequest {
  return {
    id: "request",
    organizationId: org,
    actorId: null,
    operationKey: "inventory",
    subjectKey: repositoryId,
    kind,
    claimGeneration: 3,
    attempts: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
    nextAttemptAt: new Date(),
    claimedAt: new Date(),
    lastError: null,
    payload: { repositoryId },
  };
}
const repository = {
  id: repositoryId,
  owner: "acme",
  name: "repo",
  installation: { installationId: "1" },
  issueSync: {
    issuePage: 1,
    issueCursor: null,
    scanStartedAt: null,
    lastSyncedAt: null,
  },
};
beforeEach(() => {
  vi.clearAllMocks();
  h.attempt = null;
  h.queue.runAttempt.mockImplementation(
    async (
      request: GitHubSyncRequest,
      execute: (attempt: GitHubSyncAttempt) => Promise<void>
    ) => {
      h.attempt = {
        claimId: request.id,
        rescheduled: false,
        failureRecorded: false,
      };
      await execute(h.attempt);
    }
  );
  h.queue.reschedule.mockImplementation(
    (request: GitHubSyncRequest, reason: string) => {
      if (h.attempt?.claimId === request.id) {
        h.attempt.rescheduled = true;
        h.attempt.failureRecorded ||= !isPendingReason(reason);
      }
      return Promise.resolve({ count: 1 });
    }
  );
  h.db.gitHubInstallationRepository.findFirst.mockResolvedValue(repository);
  h.db.gitHubSyncRequest.updateMany.mockResolvedValue({ count: 1 });
  h.queue.claim.mockResolvedValue(null);
  h.acquire.mockResolvedValue({
    status: GitHubProviderResultStatus.Success,
    value: {},
  });
  h.page.mockResolvedValue({
    status: GitHubProviderResultStatus.Success,
    value: { issues: [], nextPage: undefined },
  });
});
afterEach(() => {
  vi.useRealTimers();
});
async function run(request: GitHubSyncRequest) {
  h.queue.claim.mockResolvedValueOnce(request);
  await githubIssueSyncWorker.run(org, Date.now() + 1000);
}
describe("bounded server source intake", () => {
  it("persists a full page as one batch of background snapshots rather than 100 GETs or native transactions", async () => {
    const issues = Array.from({ length: 100 }, (_, index) => ({
      node_id: `I${index}`,
      number: index + 1,
      body: "Full source body",
      updated_at: "2026-12-04T00:00:00Z",
    }));
    h.page.mockResolvedValue({
      status: GitHubProviderResultStatus.Success,
      value: { issues, nextPage: 2 },
    });
    await run(claim());
    expect(h.db.gitHubSyncRequest.createMany).toHaveBeenCalledTimes(1);
    expect(
      h.db.gitHubSyncRequest.createMany.mock.calls[0][0].data
    ).toHaveLength(100);
    expect(
      h.db.gitHubSyncRequest.createMany.mock.calls[0][0].data[0]
    ).toMatchObject({
      kind: GitHubSyncWorkKind.IssueSnapshot,
      payload: { source: issues[0] },
    });
    expect(h.read).not.toHaveBeenCalled();
    expect(h.import).not.toHaveBeenCalled();
  });
  it("starts recovery from the prior completed scan with an overlap rather than enumerating all history", async () => {
    h.db.gitHubInstallationRepository.findFirst.mockResolvedValue({
      ...repository,
      issueSync: {
        ...repository.issueSync,
        lastSyncedAt: new Date("2026-12-04T12:00:00Z"),
      },
    });
    await run(claim());
    expect(h.page).toHaveBeenCalledWith(
      {},
      { owner: "acme", repo: "repo" },
      1,
      "2026-12-04T11:59:00.000Z"
    );
    expect(h.db.gitHubIssueSyncRepository.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ scanStartedAt: expect.any(Date) }),
      })
    );
  });
  it("waits for durable backfill snapshots before advancing the completed watermark", async () => {
    h.db.gitHubInstallationRepository.findFirst.mockResolvedValue({
      ...repository,
      issueSync: { ...repository.issueSync, scanStartedAt: new Date() },
    });
    await run(claim());
    expect(h.page).not.toHaveBeenCalled();
    expect(h.projectState.refreshRepository).toHaveBeenCalledWith(
      org,
      repositoryId
    );
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.anything(),
      GitHubSyncRequestReason.HistoricalImportPending,
      60
    );
  });
  it("imports the persisted historical payload without minting credentials and runs effects after the claim commits", async () => {
    const request = claim(GitHubSyncWorkKind.IssueSnapshot);
    const source = { node_id: "I1", number: 1, body: "Snapshot" };
    request.payload = { repositoryId, issueNumber: 1, source };
    h.import.mockImplementation((_org, _repo, _source, options) =>
      options.defer(() => {
        expect(h.depth).toBe(0);
        h.effect();
        return Promise.resolve();
      })
    );
    await run(request);
    expect(h.acquire).not.toHaveBeenCalled();
    expect(h.import).toHaveBeenCalledWith(
      org,
      repositoryId,
      source,
      expect.objectContaining({ historical: true })
    );
    expect(h.effect).toHaveBeenCalledTimes(1);
    expect(h.queue.settle).toHaveBeenCalledWith(request);
  });
  it("does not apply a historical page whose generation was superseded", async () => {
    const request = claim(GitHubSyncWorkKind.IssueSnapshot);
    request.payload = { repositoryId, source: { node_id: "I1" } };
    h.db.gitHubSyncRequest.updateMany.mockResolvedValue({ count: 0 });
    await run(request);
    expect(h.import).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("restarts the next page from the last row's updated_at so a mid-scan edit cannot shift an unread issue past the offset", async () => {
    h.page.mockResolvedValue({
      status: GitHubProviderResultStatus.Success,
      value: {
        issues: [],
        nextPage: 2,
        lastUpdatedAt: "2026-12-04T00:05:00Z",
      },
    });
    await run(claim());
    expect(h.db.gitHubIssueSyncRepository.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          issuePage: 1,
          issueCursor: new Date("2026-12-04T00:05:00Z"),
        }),
      })
    );
    h.db.gitHubInstallationRepository.findFirst.mockResolvedValue({
      ...repository,
      issueSync: {
        ...repository.issueSync,
        issueCursor: new Date("2026-12-04T00:05:00Z"),
        scanStartedAt: new Date(),
      },
    });
    await run(claim());
    expect(h.page).toHaveBeenLastCalledWith(
      {},
      { owner: "acme", repo: "repo" },
      1,
      "2026-12-04T00:05:00.000Z"
    );
    expect(h.projectState.refreshRepository).not.toHaveBeenCalled();
  });
  it("advances the page only while a full page shares the cursor's timestamp", async () => {
    const cursor = new Date("2026-12-04T00:05:00Z");
    h.db.gitHubInstallationRepository.findFirst.mockResolvedValue({
      ...repository,
      issueSync: {
        ...repository.issueSync,
        issueCursor: cursor,
        scanStartedAt: new Date(),
      },
    });
    h.page.mockResolvedValue({
      status: GitHubProviderResultStatus.Success,
      value: { issues: [], nextPage: 2, lastUpdatedAt: cursor.toISOString() },
    });
    await run(claim());
    expect(h.db.gitHubIssueSyncRepository.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ issuePage: 2, issueCursor: cursor }),
      })
    );
  });
  it("clears the cursor when the scan ends and polls again only after the missed-webhook interval", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-04T00:00:00Z"));
    await run(claim());
    expect(h.db.gitHubIssueSyncRepository.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ issuePage: 1, issueCursor: null }),
      })
    );
    const rearm = h.db.gitHubSyncRequest.updateMany.mock.calls.at(-1)?.[0];
    expect(rearm.data.nextAttemptAt).toEqual(new Date("2026-12-04T00:15:00Z"));
  });
  it("ends the failure streak of a claim that completed", async () => {
    const request = claim();
    await run(request);
    expect(h.queue.completeAttempt).toHaveBeenCalledWith(request);
  });
  it("does not end the failure streak of a claim its handler rescheduled", async () => {
    h.db.gitHubInstallationRepository.findFirst.mockResolvedValue(null);
    await run(claim());
    expect(h.queue.reschedule).toHaveBeenCalledTimes(1);
    expect(h.queue.completeAttempt).not.toHaveBeenCalled();
  });
  it("reschedules a failed page import exactly once with its own reason", async () => {
    h.db.gitHubSyncRequest.createMany.mockRejectedValue(new Error("boom"));
    const request = claim();
    await run(request);
    expect(h.queue.reschedule).toHaveBeenCalledTimes(1);
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      request,
      GitHubSyncRequestReason.IssueImportFailed
    );
    expect(h.queue.completeAttempt).not.toHaveBeenCalled();
    expect(h.queue.release).toHaveBeenCalledWith(request);
  });
  it("still records an operation failure when a handler throws after only a pending wait", async () => {
    h.db.gitHubInstallationRepository.findFirst.mockResolvedValue({
      ...repository,
      issueSync: { ...repository.issueSync, scanStartedAt: new Date() },
    });
    const pendingWait = h.queue.reschedule.getMockImplementation();
    h.queue.reschedule.mockImplementationOnce(
      async (request: GitHubSyncRequest, reason: string) => {
        await pendingWait?.(request, reason);
        throw new Error("boom");
      }
    );
    await run(claim());
    expect(h.queue.reschedule.mock.calls.map(([, reason]) => reason)).toEqual([
      GitHubSyncRequestReason.HistoricalImportPending,
      GitHubSyncRequestReason.SyncOperationFailed,
    ]);
  });
});
