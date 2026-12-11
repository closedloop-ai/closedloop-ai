import type { Octokit } from "@octokit/rest";
import type { GitHubSyncRequest } from "@repo/database";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  read: vi.fn(),
  import: vi.fn(),
  retry: vi.fn(),
}));
vi.mock("@repo/github/issues", () => ({ readRepositoryIssue: h.read }));
vi.mock("./import-issue", () => ({ importGitHubIssue: h.import }));
vi.mock("./request-queue", () => ({
  githubSyncRequestQueue: { reschedule: h.retry },
}));

import {
  verifyIssuePublicationTarget,
  verifyObservedIssuePublicationTarget,
} from "./publication-target";
import { GitHubSyncRequestReason } from "./sync-request-reasons";

const claim: GitHubSyncRequest = {
  id: "claim",
  organizationId: "org",
  subjectKey: "repo",
  operationKey: "write",
  kind: "publish_issue",
  actorId: "actor",
  payload: {},
  attempts: 0,
  nextAttemptAt: new Date(),
  claimedAt: new Date(),
  claimGeneration: 1,
  lastError: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};
const mirror = {
  repositoryId: "repo",
  number: 10,
  nodeId: "I1",
  repository: { owner: "closedloop-ai", name: "closedloop-ai" },
};
const source = {
  node_id: "I1",
  number: 10,
  html_url: "https://github.com/closedloop-ai/closedloop-ai/issues/10",
  repository_url: "https://api.github.com/repos/closedloop-ai/closedloop-ai",
};
beforeEach(() => vi.clearAllMocks());
describe("provider write target identity", () => {
  it("accepts the same stable source identity and never reimports it", async () => {
    expect(
      await verifyObservedIssuePublicationTarget(claim, mirror, source)
    ).toBe(true);
    expect(h.import).not.toHaveBeenCalled();
  });
  it("imports a redirect before retrying and never authorizes its old alias", async () => {
    const moved = {
      ...source,
      number: 20,
      html_url: "https://github.com/closedloop-ai/other/issues/20",
      repository_url: "https://api.github.com/repos/closedloop-ai/other",
    };
    expect(
      await verifyObservedIssuePublicationTarget(claim, mirror, moved)
    ).toBe(false);
    expect(h.import).toHaveBeenCalledWith("org", "repo", moved);
    expect(h.retry).toHaveBeenCalledWith(
      claim,
      GitHubSyncRequestReason.IssueTargetChanged,
      1
    );
  });
  it("rejects a reused source number with a different node identity", async () => {
    expect(
      await verifyObservedIssuePublicationTarget(claim, mirror, {
        ...source,
        node_id: "DIFFERENT",
      })
    ).toBe(false);
  });
  it("preserves a throttled preflight retry window without authorizing any mutation", async () => {
    h.read.mockResolvedValue({
      status: GitHubProviderResultStatus.ProviderRateLimit,
      retryAfterSeconds: 600,
    });
    expect(
      await verifyIssuePublicationTarget(claim, {} as Octokit, mirror)
    ).toBe(false);
    expect(h.retry).toHaveBeenCalledWith(
      claim,
      GitHubProviderResultStatus.ProviderRateLimit,
      600
    );
    expect(h.import).not.toHaveBeenCalled();
  });
});
