import type { GitHubSyncRequest } from "@repo/database";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  db: {
    gitHubIssueMirror: { findFirst: vi.fn() },
    gitHubProjectMirror: { findMany: vi.fn() },
  },
  queue: { enqueue: vi.fn(), reschedule: vi.fn(), settle: vi.fn() },
  acquire: vi.fn(),
  membership: vi.fn(),
}));
vi.mock("@repo/database", async (original) => ({
  ...(await original<object>()),
  withDb: Object.assign((fn: (db: typeof h.db) => unknown) => fn(h.db), {
    tx: (fn: (db: typeof h.db) => unknown) => fn(h.db),
  }),
}));
vi.mock("@repo/github/issues", () => ({
  readIssueProjectMembershipPage: h.membership,
}));
vi.mock("@/lib/github/installation-client", () => ({
  acquireInstallationClient: h.acquire,
}));
vi.mock("./request-queue", () => ({ githubSyncRequestQueue: h.queue }));
vi.mock("./status-mapping-worker", () => ({
  githubIssueStatusMappingWorker: { refresh: vi.fn() },
}));

import {
  githubIssueProjectMembershipService,
  projectImportWaitSeconds,
} from "./issue-project-membership-service";
import { GitHubSyncRequestReason } from "./sync-request-reasons";
import { GitHubSyncWorkKind } from "./work-kind";

const now = new Date("2026-12-07T12:00:00Z");
const organizationId = "01900000-0000-7000-8000-000000000001";
const artifactId = "01900000-0000-7000-8000-000000000002";
const repositoryId = "01900000-0000-7000-8000-000000000003";
const claim: GitHubSyncRequest = {
  id: "01900000-0000-7000-8000-000000000004",
  organizationId,
  actorId: null,
  subjectKey: repositoryId,
  operationKey: `issue-project-membership:${artifactId}`,
  kind: GitHubSyncWorkKind.IssueProjectMembership,
  payload: { artifactId },
  claimGeneration: 2,
  claimedAt: now,
  attempts: 1,
  nextAttemptAt: now,
  createdAt: now,
  updatedAt: now,
  lastError: null,
};
function secondsAgo(seconds: number) {
  return new Date(now.getTime() - seconds * 1000);
}
function projectRead(createdAt: Date, nextAttemptAt = createdAt) {
  return { createdAt, nextAttemptAt };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  h.db.gitHubIssueMirror.findFirst.mockResolvedValue({
    nodeId: "I_1",
    host: "github.com",
    repositoryId,
    repository: { installation: { installationId: "1" } },
  });
  h.db.gitHubProjectMirror.findMany.mockResolvedValue([]);
  h.acquire.mockResolvedValue({
    status: GitHubProviderResultStatus.Success,
    value: {},
  });
  h.membership.mockResolvedValue({
    status: GitHubProviderResultStatus.Success,
    value: {
      nodes: [{ project: { id: "PVT_missing" } }],
      pageInfo: { hasNextPage: false },
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("waiting for a missing Project import", () => {
  it("polls again after one second while the Project read is new", () => {
    expect(projectImportWaitSeconds([projectRead(now)], now)).toBe(1);
  });
  it("backs off with the age of a Project read that has not produced a mirror", () => {
    expect(projectImportWaitSeconds([projectRead(secondsAgo(40))], now)).toBe(
      40
    );
    expect(projectImportWaitSeconds([projectRead(secondsAgo(3600))], now)).toBe(
      300
    );
  });
  it("waits at least until the Project read's own next attempt", () => {
    expect(
      projectImportWaitSeconds(
        [projectRead(now, new Date(now.getTime() + 300_000))],
        now
      )
    ).toBe(300);
  });
  it("reschedules the membership read with the backoff of its stalled Project read", async () => {
    h.queue.enqueue.mockResolvedValue(projectRead(secondsAgo(120)));
    await githubIssueProjectMembershipService.execute(claim);
    expect(h.queue.enqueue).toHaveBeenCalledWith(
      organizationId,
      expect.objectContaining({ operationKey: "project-read:PVT_missing" })
    );
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      claim,
      GitHubSyncRequestReason.ProjectImportPending,
      120
    );
  });
});
