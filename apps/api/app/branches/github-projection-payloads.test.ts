import { GitHubPRState } from "@repo/api/src/types/github";
import { GitHubActorType } from "@repo/api/src/types/github-actor";
import { describe, expect, it } from "vitest";
import { createPullRequest } from "@/__tests__/fixtures/github-webhook-fixtures";
import { pullRequestInput } from "@/__tests__/support/branches/github-projection-writer.test-fixtures";
import { pullRequestToDetailUpdate } from "@/app/webhooks/github/handlers/pull-request-detail-update";
import {
  buildPullRequestDetailCreate,
  buildPullRequestDetailUpdate,
} from "./github-projection-writer";

describe("PullRequestDetail projection payloads", () => {
  it("leaves the exact PR-head pair to the authority compare-and-set", () => {
    const input = {
      ...pullRequestInput(),
      headRefOid: "exact-head-oid",
    };

    const create = buildPullRequestDetailCreate(input);
    const update = buildPullRequestDetailUpdate(input);

    expect(create).not.toHaveProperty("headRefName");
    expect(create).not.toHaveProperty("headRefOid");
    expect(update).not.toHaveProperty("headRefName");
    expect(update).not.toHaveProperty("headRefOid");
  });

  it("omits the unique-key number on update while the create shape still sets it", () => {
    const input = pullRequestInput();

    expect(buildPullRequestDetailCreate(input).number).toBe(input.number);
    expect(buildPullRequestDetailUpdate(input)).not.toHaveProperty("number");
  });

  it("persists the PR's own base ref on both the create and the update shape", () => {
    const input = { ...pullRequestInput(), baseBranch: "release/24" };

    expect(buildPullRequestDetailCreate(input).baseRefName).toBe("release/24");
    expect(buildPullRequestDetailUpdate(input).baseRefName).toBe("release/24");
  });

  it("stores no base ref rather than an empty one when the producer measured none", () => {
    const input = { ...pullRequestInput(), baseBranch: "" };

    expect(buildPullRequestDetailCreate(input).baseRefName).toBeNull();
  });

  it("leaves a measured base ref alone when a poorer producer reports none", () => {
    const input = { ...pullRequestInput(), baseBranch: "" };

    expect(buildPullRequestDetailUpdate(input)).not.toHaveProperty(
      "baseRefName"
    );
  });

  it("clears stored author identity when the provider reports a ghost author", () => {
    const update = buildPullRequestDetailUpdate({
      ...pullRequestInput(),
      authorLogin: null,
      authorProviderUserId: null,
      authorActorType: null,
    });

    expect(update.authorLogin).toBeNull();
    expect(update.authorProviderUserId).toBeNull();
    expect(update.authorActorType).toBeNull();
  });

  it("maps the webhook detail lane's columns through the shared builder", () => {
    const pullRequest = createPullRequest({
      number: 123,
      title: "Shared writer",
      html_url: "https://github.com/acme/app/pull/123",
      additions: 44,
      deletions: 6,
      changed_files: 3,
    });
    pullRequest.base.ref = "release/24";
    pullRequest.user.login = "octocat";
    pullRequest.user.id = 123;
    pullRequest.user.type = GitHubActorType.User;

    const { body: _builderBody, ...sharedColumns } =
      buildPullRequestDetailUpdate(
        {
          number: 123,
          title: "Shared writer",
          htmlUrl: "https://github.com/acme/app/pull/123",
          baseBranch: "release/24",
          prState: GitHubPRState.Open,
          isDraft: false,
          additions: 44,
          deletions: 6,
          changedFiles: 3,
          githubCreatedAt: new Date("2026-02-10T00:00:00Z"),
          githubUpdatedAt: new Date("2026-02-10T00:00:00Z"),
          closedAt: null,
          mergedAt: null,
          mergeCommitSha: null,
          authorLogin: "octocat",
          authorProviderUserId: "123",
          authorActorType: GitHubActorType.User,
        },
        { setCurrent: false }
      );
    const webhookUpdate = pullRequestToDetailUpdate(pullRequest);

    expect(sharedColumns.baseRefName).toBe("release/24");
    expect(sharedColumns.authorLogin).toBe("octocat");
    expect(sharedColumns.authorProviderUserId).toBe("123");
    expect(webhookUpdate).toMatchObject(sharedColumns);
    expect(webhookUpdate.body).toBeNull();
    expect(sharedColumns).not.toHaveProperty("isCurrent");
  });
});
