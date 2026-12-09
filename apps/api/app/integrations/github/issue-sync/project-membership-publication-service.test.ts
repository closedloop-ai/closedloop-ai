import { GitHubProjectCommandKind } from "@repo/api/src/types/github-issue-sync";
import { ProjectStatus } from "@repo/api/src/types/project";
import type { GitHubSyncRequest } from "@repo/database";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import type { Octokit } from "@repo/github/user-token-auth";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  db: {
    gitHubIssueMirror: { findFirst: vi.fn() },
    gitHubSyncRequest: { updateMany: vi.fn() },
  },
  addItem: vi.fn(),
  removeItem: vi.fn(),
  memberships: vi.fn(),
  finish: vi.fn(),
  queue: { reschedule: vi.fn(), refreshBeforeWrite: vi.fn() },
}));
vi.mock("@repo/database", () => ({
  GitHubInstallationStatus: { ACTIVE: "ACTIVE" },
  withDb: Object.assign((fn: (db: typeof h.db) => unknown) => fn(h.db), {
    tx: (fn: (db: typeof h.db) => unknown) => fn(h.db),
  }),
}));
vi.mock("@repo/github/issue-projects", async (original) => ({
  ...(await original<object>()),
  addIssueProjectItemWithProviderResult: h.addItem,
  removeIssueProjectItemWithProviderResult: h.removeItem,
}));
vi.mock("@repo/github/issues", () => ({
  readIssueProjectMembershipPage: h.memberships,
}));
vi.mock("./request-queue", () => ({ githubSyncRequestQueue: h.queue }));
vi.mock("./publication-target", () => ({
  verifyIssuePublicationTarget: async () => true,
}));
vi.mock("./project-publication-receipts", () => ({
  finishProjectPublication: h.finish,
}));

import { publishProjectMembership } from "./project-membership-publication-service";
import type { GitHubProjectPublicationMirror } from "./project-publication-receipts";
import {
  type Publication,
  projectPublicationSchema,
} from "./project-publication-state";
import { GitHubSyncRequestReason } from "./sync-request-reasons";

const org = "01900000-0000-7000-8000-000000000001";
const projectId = "01900000-0000-7000-8000-000000000002";
const artifactId = "01900000-0000-7000-8000-000000000003";
const done = { hasNextPage: false, endCursor: null };
const mirror = { nodeId: "PROJECT" } as GitHubProjectPublicationMirror;
const client = {} as Octokit;
const claim = {
  id: "01900000-0000-7000-8000-000000000004",
  organizationId: org,
  claimGeneration: 1,
  claimedAt: new Date(),
  attempts: 0,
} as GitHubSyncRequest;
let stored: unknown;

beforeEach(() => {
  h.db.gitHubIssueMirror.findFirst.mockResolvedValue({
    artifactId,
    nodeId: "ISSUE",
    repository: {},
  });
  h.db.gitHubSyncRequest.updateMany.mockImplementation(({ data }) => {
    stored = data.payload;
    return Promise.resolve({ count: 1 });
  });
  h.queue.refreshBeforeWrite.mockResolvedValue(true);
  h.addItem.mockResolvedValue(success({}));
  h.removeItem.mockResolvedValue(success({}));
});

describe("deferred Project membership observation", () => {
  for (const present of [true, false]) {
    it(`re-reads GitHub after an unobserved ${present ? "add" : "remove"} instead of repeating the write`, async () => {
      const command = {
        kind: GitHubProjectCommandKind.Membership,
        projectId,
        artifactId,
        present,
      } as const;
      const before = present
        ? []
        : [{ id: "ITEM", project: { id: "PROJECT" } }];
      const after = present ? [{ id: "ITEM", project: { id: "PROJECT" } }] : [];
      h.memberships
        .mockResolvedValueOnce(success({ nodes: before, pageInfo: done }))
        .mockResolvedValueOnce(success({ nodes: before, pageInfo: done }))
        .mockResolvedValueOnce(success({ nodes: after, pageInfo: done }));
      stored = undefined;

      await publish(command);
      await publish(command);
      expect(h.queue.reschedule).toHaveBeenCalledWith(
        claim,
        GitHubSyncRequestReason.ProviderWriteNotObserved,
        5
      );
      await publish(command);

      expect(h.memberships).toHaveBeenCalledTimes(3);
      expect(h.addItem).toHaveBeenCalledTimes(present ? 1 : 0);
      expect(h.removeItem).toHaveBeenCalledTimes(present ? 0 : 1);
      expect(h.finish).toHaveBeenCalledTimes(1);
    });
  }
});

function publish(
  command: Parameters<typeof publishProjectMembership>[2]
): Promise<void> {
  const input: Publication = projectPublicationSchema.parse(
    stored ?? { command, desired: desired(), base: {} }
  );
  return publishProjectMembership(claim, input, command, mirror, client);
}

function desired() {
  return { name: "Project", description: "", status: ProjectStatus.InProgress };
}

function success<T>(value: T) {
  return { status: GitHubProviderResultStatus.Success, value };
}
