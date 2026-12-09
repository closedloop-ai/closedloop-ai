import type { GitHubSyncRequest } from "@repo/database";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  db: {
    gitHubInstallationRepository: { findFirst: vi.fn() },
    gitHubIssueSyncConfig: { findUnique: vi.fn() },
    gitHubIssueSyncRepository: { updateMany: vi.fn() },
    gitHubIssueMirror: { updateMany: vi.fn() },
    gitHubProjectMirror: { updateMany: vi.fn() },
    gitHubSyncRequest: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      updateMany: vi.fn(),
      createMany: vi.fn(),
      upsert: vi.fn(),
    },
    $queryRaw: vi.fn(),
  },
  acquire: vi.fn(),
  page: vi.fn(),
  projectState: { refresh: vi.fn(), refreshRepository: vi.fn() },
}));
vi.mock("@repo/database", async (original) => ({
  ...(await original<object>()),
  withDb: Object.assign((fn: (db: typeof h.db) => unknown) => fn(h.db), {
    tx: (fn: (db: typeof h.db) => unknown) => fn(h.db),
    inTransaction: () => false,
  }),
}));
vi.mock("@/lib/github/installation-client", () => ({
  acquireInstallationClient: h.acquire,
}));
vi.mock("@repo/github/issues", async (original) => ({
  ...(await original<object>()),
  readRepositoryIssuePage: h.page,
}));
vi.mock("./issue-state-projection-service", () => ({
  githubIssueStateProjectionService: h.projectState,
}));

import { GitHubSyncRequestReason } from "./sync-request-reasons";
import { GitHubSyncWorkKind } from "./work-kind";
import { githubIssueSyncWorker } from "./worker";

const organizationId = "01900000-0000-7000-8000-000000000001";
const repositoryId = "01900000-0000-7000-8000-000000000002";
const request: GitHubSyncRequest = {
  id: "01900000-0000-7000-8000-000000000003",
  organizationId,
  actorId: null,
  operationKey: "repository",
  subjectKey: repositoryId,
  kind: GitHubSyncWorkKind.Repository,
  claimGeneration: 7,
  attempts: 3,
  createdAt: new Date(),
  updatedAt: new Date(),
  nextAttemptAt: new Date(),
  claimedAt: new Date(),
  lastError: null,
  payload: { repositoryId },
};

beforeEach(() => {
  h.db.gitHubIssueSyncConfig.findUnique.mockResolvedValue({ enabled: true });
  h.db.gitHubSyncRequest.findMany.mockResolvedValue([request]);
  h.db.gitHubSyncRequest.findFirst.mockImplementation(({ where }) =>
    Promise.resolve(where.id ? { ...request } : null)
  );
  h.db.$queryRaw.mockResolvedValue([{ acquired: true }]);
  h.db.gitHubSyncRequest.updateMany.mockResolvedValue({ count: 1 });
  h.db.gitHubSyncRequest.createMany.mockRejectedValue(new Error("boom"));
  h.db.gitHubInstallationRepository.findFirst.mockResolvedValue({
    id: repositoryId,
    owner: "acme",
    name: "repo",
    installation: { installationId: "1" },
    issueSync: null,
  });
  h.acquire.mockResolvedValue({
    status: GitHubProviderResultStatus.Success,
    value: {},
  });
  h.page.mockResolvedValue({
    status: GitHubProviderResultStatus.Success,
    value: { issues: [{ node_id: "I1", number: 1, updated_at: "x" }] },
  });
});

describe("a handler that reschedules and then throws", () => {
  it("is rescheduled once and raises one failure notification", async () => {
    h.db.gitHubSyncRequest.findMany.mockResolvedValueOnce([request]);
    h.db.gitHubSyncRequest.findMany.mockResolvedValue([]);
    await githubIssueSyncWorker.run(organizationId, Date.now() + 1000);
    const reschedules = h.db.gitHubSyncRequest.updateMany.mock.calls.filter(
      ([call]) => call.data.lastError !== undefined
    );
    expect(reschedules.map(([call]) => call.data.lastError)).toEqual([
      GitHubSyncRequestReason.IssueImportFailed,
    ]);
    expect(h.db.gitHubSyncRequest.upsert).toHaveBeenCalledTimes(1);
    expect(h.db.gitHubSyncRequest.upsert.mock.calls[0][0].create).toMatchObject(
      {
        kind: GitHubSyncWorkKind.NotifyFailure,
        payload: { reason: GitHubSyncRequestReason.IssueImportFailed },
      }
    );
  });
});
