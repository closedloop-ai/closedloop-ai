import type { PullRequestLabeledEvent } from "@octokit/webhooks-types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { deliverGitHubWebhook } from "@/__tests__/support/webhooks/github/github-webhook-route-delivery.test-helpers";
import {
  createPullRequestWebhookTx,
  type PullRequestWebhookTx,
} from "@/__tests__/support/webhooks/github/pull-request-handler.test-mocks";
import {
  HANDLED_ACTIONS,
  handlePullRequest,
  LINKAGE_ACTIONS,
} from "@/app/webhooks/github/handlers/pull-request-handler";
import {
  createHandledPullRequestEvent,
  createInstallationLite,
  createPullRequest,
  createPullRequestForAction,
  createPullRequestReopenedEvent,
  createRepository,
  createSender,
} from "../fixtures/github-webhook-fixtures";

const mocks = vi.hoisted(() => ({
  persistActivity: vi.fn(async () => ({
    status: "persisted",
    persistenceStatus: "inserted",
  })),
  reconcileLabels: vi.fn(async () => undefined),
  withDbTx: vi.fn(),
  nextHeaders: vi.fn(),
}));

vi.mock("next/headers", () => ({ headers: mocks.nextHeaders }));

vi.mock(
  "@/app/integrations/github/issue-sync/pull-request-issue-references-service",
  () => ({
    githubPullRequestIssueReferencesService: {
      enqueue: vi.fn(async () => null),
    },
  })
);
vi.mock("@/app/integrations/github/issue-sync/schedule", () => ({
  scheduleGitHubIssueSync: vi.fn(),
}));

vi.mock(
  "@/app/webhooks/github/handlers/pull-request-branch-owner-seed",
  () => ({
    seedPullRequestBranchOwner: vi.fn().mockResolvedValue(undefined),
  })
);

vi.mock("@repo/database", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const withDb = vi.fn();
  Object.assign(withDb, { tx: mocks.withDbTx });
  return { ...actual, withDb };
});

vi.mock("@repo/github/artifact-reference-parser", () => ({
  parseArtifactReferences: vi.fn(() => []),
}));

vi.mock("@/app/branches/branch-service", () => ({
  branchService: { upsertBranchArtifact: vi.fn() },
}));

vi.mock(
  "@/app/webhooks/github/handlers/pull-request-label-reconciliation",
  () => ({
    reconcilePullRequestLabelsForWebhook: mocks.reconcileLabels,
  })
);

vi.mock("@/app/webhooks/github/handlers/branch-activity-producer", () => ({
  GitHubBranchActivityEventName: { PullRequest: "pull_request" },
  persistGitHubBranchActivity: mocks.persistActivity,
}));

describe("handlePullRequest guards", () => {
  let tx: PullRequestWebhookTx;

  beforeEach(() => {
    vi.clearAllMocks();
    tx = createPullRequestWebhookTx();
    mocks.withDbTx.mockImplementation((callback) => callback(tx));
    tx.gitHubInstallationRepository.findFirst.mockResolvedValue({
      fullName: "acme/widgets",
      id: "repo-uuid-exists",
      installation: { organizationId: ORG_ID, installationId: "99" },
    });
    tx.pullRequestDetail.findUnique.mockResolvedValue(null);
    tx.branchDetail.findFirst.mockResolvedValue(null);
  });

  it("does not produce activity for a PR with no materialized Branch", async () => {
    const repository = createRepository(333);
    const pullRequest = createPullRequest({ number: 51, title: "Unknown PR" });

    await handlePullRequest(
      createPullRequestReopenedEvent(pullRequest, { repository })
    );

    expect(mocks.persistActivity).not.toHaveBeenCalled();
    expect(tx.pullRequestDetail.findUnique).toHaveBeenCalledTimes(3);
  });

  it("skips database and activity writes for an unsupported action", async () => {
    const repository = createRepository(444);
    const pullRequest = createPullRequest({ number: 52, title: "Labeled PR" });
    const event: PullRequestLabeledEvent = {
      action: "labeled",
      number: pullRequest.number,
      pull_request: pullRequest,
      label: {
        id: 208_045_946,
        node_id: "MDU6TGFiZWwyMDgwNDU5NDY=",
        url: "https://api.github.com/repos/owner/test-repo/labels/bug",
        name: "bug",
        description: "Something isn't working",
        color: "f29513",
        default: true,
      },
      repository,
      sender: createSender(),
      installation: createInstallationLite(),
    };

    const response = await deliverGitHubWebhook(mocks.nextHeaders, {
      eventType: "pull_request",
      payload: event,
    });

    await expect(response.json()).resolves.toEqual({
      message: "Ignoring unhandled pull_request action: labeled",
      ok: true,
    });
    expect(mocks.withDbTx).not.toHaveBeenCalled();
    expect(mocks.persistActivity).not.toHaveBeenCalled();
  });

  const nonLinkageHandledActions = [...HANDLED_ACTIONS].filter(
    (action) => !LINKAGE_ACTIONS.has(action)
  );

  it.each(nonLinkageHandledActions)(
    "skips linkage and returns success for a missing PR on a non-linkage %s action",
    async (action) => {
      const repository = createRepository(555);
      const pullRequest = createPullRequestForAction(action, {
        number: 53,
        title: "Untracked PR",
      });

      const response = await handlePullRequest(
        createHandledPullRequestEvent(action, pullRequest, { repository })
      );

      expect(mocks.persistActivity).not.toHaveBeenCalled();
      expect(tx.pullRequestDetail.findUnique).toHaveBeenCalledTimes(2);
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toMatchObject({ ok: true });
    }
  );
});

const ORG_ID = "org-uuid-guards";
