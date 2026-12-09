import type { GitHubSyncRequest } from "@repo/database";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  installation: vi.fn(),
  lock: vi.fn(),
  client: vi.fn(),
  list: vi.fn(),
  enqueue: vi.fn(),
  retry: vi.fn(),
}));
vi.mock("@repo/database", () => ({
  GitHubInstallationStatus: { ACTIVE: "ACTIVE" },
  withDb: Object.assign(
    (fn: (db: unknown) => unknown) =>
      fn({
        gitHubInstallation: { findFirst: h.installation },
        gitHubSyncRequest: { updateMany: h.lock },
      }),
    {
      tx: (fn: (db: unknown) => unknown) =>
        fn({
          gitHubInstallation: { findFirst: h.installation },
          gitHubSyncRequest: { updateMany: h.lock },
        }),
    }
  ),
}));
vi.mock("@repo/github/issue-projects", () => ({
  listOwnerIssueProjectsWithProviderResult: h.list,
}));
vi.mock("@/lib/github/installation-client", () => ({
  acquireInstallationClient: h.client,
}));
vi.mock("./request-queue", () => ({
  githubSyncRequestQueue: { enqueue: h.enqueue, reschedule: h.retry },
}));

import { githubProjectInventoryService } from "./project-inventory-service";
import { GitHubSyncRequestReason } from "./sync-request-reasons";

const org = "01900000-0000-7000-8000-000000000001";
const installationId = "01900000-0000-7000-8000-000000000002";
const claim: GitHubSyncRequest = {
  id: "claim",
  organizationId: org,
  subjectKey: "installation",
  operationKey: "inventory",
  kind: "project_inventory",
  actorId: null,
  payload: { installationId },
  attempts: 0,
  nextAttemptAt: new Date(),
  claimedAt: new Date(),
  claimGeneration: 2,
  lastError: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};
const page = {
  id: "O1",
  login: "closedloop-ai",
  projectsV2: {
    nodes: [{ id: "P1", owner: { id: "O1" } }],
    pageInfo: { hasNextPage: false, endCursor: null },
  },
};
beforeEach(() => {
  vi.clearAllMocks();
  h.installation.mockResolvedValue({
    id: installationId,
    accountLogin: "closedloop-ai",
    installationId: "123",
  });
  h.client.mockResolvedValue({
    status: GitHubProviderResultStatus.Success,
    value: { appRead: true },
  });
  h.list.mockResolvedValue({
    status: GitHubProviderResultStatus.Success,
    value: page,
  });
  h.lock.mockResolvedValue({ count: 1 });
});
describe("owner Project inventory", () => {
  it("queues an empty-repository Project by installation identity without inventing a repository", async () => {
    await githubProjectInventoryService.execute(claim);
    expect(h.enqueue).toHaveBeenCalledWith(
      org,
      expect.objectContaining({
        operationKey: "project-read:P1",
        payload: { installationId, projectId: "P1", historical: true },
      })
    );
    expect(h.lock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          payload: { installationId },
          claimedAt: null,
        }),
      })
    );
  });
  it("preserves paging until all account Projects are enumerated", async () => {
    h.list.mockResolvedValue({
      status: GitHubProviderResultStatus.Success,
      value: {
        ...page,
        projectsV2: {
          ...page.projectsV2,
          pageInfo: { hasNextPage: true, endCursor: "next" },
        },
      },
    });
    await githubProjectInventoryService.execute(claim);
    expect(h.lock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          payload: { installationId, after: "next" },
        }),
      })
    );
  });
  it("does not enqueue foreign-owner Projects even when a provider response includes them", async () => {
    h.list.mockResolvedValue({
      status: GitHubProviderResultStatus.Success,
      value: {
        ...page,
        projectsV2: {
          ...page.projectsV2,
          nodes: [{ id: "FOREIGN", owner: { id: "other" } }],
        },
      },
    });
    await githubProjectInventoryService.execute(claim);
    expect(h.enqueue).not.toHaveBeenCalled();
    expect(h.retry).toHaveBeenCalledWith(
      claim,
      GitHubSyncRequestReason.ProjectOwnerScopeMismatch,
      300
    );
  });
  it("cannot emit source jobs from an expired generation", async () => {
    h.lock.mockResolvedValue({ count: 0 });
    await githubProjectInventoryService.execute(claim);
    expect(h.enqueue).not.toHaveBeenCalled();
  });
  it("checks active same-org installation before acquiring credentials", async () => {
    h.installation.mockResolvedValue(null);
    await githubProjectInventoryService.execute(claim);
    expect(h.client).not.toHaveBeenCalled();
    expect(h.installation).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: installationId, organizationId: org, status: "ACTIVE" },
      })
    );
  });
  it("preserves provider retry delays instead of restarting its cursor", async () => {
    h.list.mockResolvedValue({
      status: GitHubProviderResultStatus.ProviderRateLimit,
      retryAfterSeconds: 600,
    });
    await githubProjectInventoryService.execute(claim);
    expect(h.retry).toHaveBeenCalledWith(
      claim,
      GitHubProviderResultStatus.ProviderRateLimit,
      600
    );
    expect(h.lock).not.toHaveBeenCalled();
  });
});
