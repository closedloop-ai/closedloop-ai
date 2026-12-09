import {
  type ArtifactLinkBranchMeasurements,
  ArtifactSubtype,
  ArtifactType,
  LinkType,
} from "@repo/api/src/types/artifact";
import { ChecksStatus } from "@repo/api/src/types/branch-checks";
import { GitHubPRState } from "@repo/api/src/types/github";
import {
  linkEndpoint,
  pullRequestDetail,
  resolvedLink,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/__tests__/support/linked-artifact-fixtures";
import { describe, expect, it } from "vitest";
import {
  type IssueLinkHosts,
  issueLinkedWorkBranches,
  issueParent,
  issueSubIssueRows,
} from "../issue-v2-links";

const ISSUE_ID = "issue-1";
const HOSTS: IssueLinkHosts = {
  branchHref: (endpoint) => `/branches/${endpoint.id}`,
  documentHref: (slug) => `/documents/${slug}`,
};

const self = linkEndpoint({
  id: ISSUE_ID,
  subtype: ArtifactSubtype.Feature,
  type: ArtifactType.Document,
});
const child = linkEndpoint({
  id: "issue-2",
  name: "Child issue",
  slug: "ISS-2",
  subtype: ArtifactSubtype.Feature,
  type: ArtifactType.Document,
});
const parent = linkEndpoint({
  id: "issue-0",
  name: "Parent issue",
  slug: "ISS-0",
  subtype: ArtifactSubtype.Feature,
  type: ArtifactType.Document,
});
const plan = linkEndpoint({
  id: "plan-1",
  slug: "PLN-1",
  subtype: ArtifactSubtype.ImplementationPlan,
  type: ArtifactType.Document,
});

describe("issueSubIssueRows (ISS-13436)", () => {
  it("lists only the issues this issue produces, linked to their pages", () => {
    const rows = issueSubIssueRows(
      HOSTS,
      [
        resolvedLink("l1", LinkType.Produces, self, child),
        resolvedLink("l2", LinkType.Produces, parent, self),
        resolvedLink("l3", LinkType.Produces, self, plan),
        resolvedLink("l4", LinkType.Blocks, self, child),
      ],
      ISSUE_ID
    );
    expect(rows.map((row) => [row.slug, row.href])).toEqual([
      ["ISS-2", "/documents/ISS-2"],
    ]);
  });

  it("is empty when the issue produces no issue", () => {
    expect(issueSubIssueRows(HOSTS, [], ISSUE_ID)).toEqual([]);
  });
});

describe("issueParent (ISS-13436, DI-13)", () => {
  it("is the issue that produces this one, linked to its page", () => {
    expect(
      issueParent(
        HOSTS,
        [
          resolvedLink("l1", LinkType.Produces, self, child),
          resolvedLink("l2", LinkType.Produces, plan, self),
          resolvedLink("l3", LinkType.Blocks, parent, self),
          resolvedLink("l4", LinkType.Produces, parent, self),
        ],
        ISSUE_ID
      )
    ).toEqual({
      href: "/documents/ISS-0",
      slug: "ISS-0",
      title: "Parent issue",
    });
  });

  it("is null when no issue produces this one", () => {
    expect(
      issueParent(
        HOSTS,
        [
          resolvedLink("l1", LinkType.Produces, self, child),
          resolvedLink("l2", LinkType.Produces, plan, self),
        ],
        ISSUE_ID
      )
    ).toBeNull();
  });
});

describe("issueLinkedWorkBranches (ISS-13436)", () => {
  it("reads each linked branch once, from either end, with its pull request", () => {
    const branch = linkEndpoint({
      branch: {
        branchName: "feat/lanes",
        currentPullRequest: pullRequestDetail({
          checksStatus: null,
          htmlUrl: "https://github.com/acme/app/pull/7",
          number: 7,
          prState: GitHubPRState.Merged,
          repositoryFullName: "acme/app",
          title: "Lanes",
        }),
      },
      id: "branch-1",
      type: ArtifactType.Branch,
    });
    const branches = issueLinkedWorkBranches(
      HOSTS,
      [
        resolvedLink("l1", LinkType.Produces, self, branch),
        resolvedLink("l2", LinkType.RelatesTo, branch, self),
      ],
      ISSUE_ID
    );
    expect(branches).toEqual([
      {
        additions: null,
        checksPassed: null,
        checksStatus: null,
        checksTotal: null,
        deletions: null,
        href: "/branches/branch-1",
        key: "branch-1",
        name: "feat/lanes",
        pullRequest: {
          number: 7,
          state: GitHubPRState.Merged,
          title: "Lanes",
          url: "https://github.com/acme/app/pull/7",
        },
        repoShortName: "app",
      },
    ]);
  });

  it("serves a measured branch's checks count and changed lines (ISS-13609)", () => {
    const [branch] = issueLinkedWorkBranches(
      HOSTS,
      [
        resolvedLink(
          "l1",
          LinkType.RelatesTo,
          self,
          measuredBranch("branch-1", {
            pullRequest: MEASURED_PULL_REQUEST,
            checksStatus: ChecksStatus.Failing,
            checksPassed: 2,
            checksTotal: 3,
            additions: 12,
            deletions: 8,
          })
        ),
      ],
      ISSUE_ID
    );
    expect(branch).toMatchObject({
      checksStatus: ChecksStatus.Failing,
      checksPassed: 2,
      checksTotal: 3,
      additions: 12,
      deletions: 8,
    });
  });

  it("states a measured absence as unknown, and falls back to the pull request's word only without measurements (ISS-13609)", () => {
    const [unmeasured, unrequested] = issueLinkedWorkBranches(
      HOSTS,
      [
        resolvedLink(
          "l1",
          LinkType.RelatesTo,
          self,
          measuredBranch("branch-1", {
            pullRequest: MEASURED_PULL_REQUEST,
            checksStatus: null,
            checksPassed: null,
            checksTotal: null,
            additions: 4,
            deletions: 1,
          })
        ),
        resolvedLink(
          "l2",
          LinkType.RelatesTo,
          self,
          measuredBranch("branch-2", undefined)
        ),
      ],
      ISSUE_ID
    );
    expect(unmeasured).toMatchObject({
      checksStatus: null,
      checksPassed: null,
      checksTotal: null,
      additions: 4,
      deletions: 1,
    });
    expect(unrequested).toMatchObject({
      checksStatus: ChecksStatus.Pending,
      checksPassed: null,
      checksTotal: null,
      additions: null,
      deletions: null,
    });
  });

  it("names the pull request its measurements were taken on, and the pointer when none was measured (ISS-13609 review)", () => {
    const [measuredOther, measuredNone, unrequested] = issueLinkedWorkBranches(
      HOSTS,
      [
        resolvedLink(
          "l1",
          LinkType.RelatesTo,
          self,
          measuredBranch("branch-1", {
            ...UNMEASURED,
            pullRequest: MEASURED_PULL_REQUEST,
          })
        ),
        resolvedLink(
          "l2",
          LinkType.RelatesTo,
          self,
          measuredBranch("branch-2", { ...UNMEASURED, pullRequest: null })
        ),
        resolvedLink(
          "l3",
          LinkType.RelatesTo,
          self,
          measuredBranch("branch-3", undefined)
        ),
      ],
      ISSUE_ID
    );
    expect(measuredOther).toMatchObject({
      repoShortName: "web",
      pullRequest: {
        number: 9,
        title: "Measured PR",
        state: GitHubPRState.Merged,
        url: "https://github.com/acme/web/pull/9",
      },
    });
    expect(measuredNone?.pullRequest).toMatchObject({
      number: 8,
      state: GitHubPRState.Open,
    });
    expect(unrequested?.pullRequest).toMatchObject({
      number: 8,
      state: GitHubPRState.Open,
    });
  });

  it("is empty when no branch is linked", () => {
    expect(
      issueLinkedWorkBranches(
        HOSTS,
        [resolvedLink("l1", LinkType.Produces, self, child)],
        ISSUE_ID
      )
    ).toEqual([]);
  });
});

function measuredBranch(
  id: string,
  measurements: ArtifactLinkBranchMeasurements | undefined
) {
  return linkEndpoint({
    branch: {
      branchName: id,
      currentPullRequest: pullRequestDetail({
        checksStatus: ChecksStatus.Pending,
        number: 8,
        prState: GitHubPRState.Open,
      }),
      ...(measurements && { measurements }),
    },
    id,
    type: ArtifactType.Branch,
  });
}

const MEASURED_PULL_REQUEST = {
  number: 9,
  title: "Measured PR",
  prState: GitHubPRState.Merged,
  htmlUrl: "https://github.com/acme/web/pull/9",
  repositoryFullName: "acme/web",
};

const UNMEASURED = {
  checksStatus: null,
  checksPassed: null,
  checksTotal: null,
  additions: null,
  deletions: null,
};
