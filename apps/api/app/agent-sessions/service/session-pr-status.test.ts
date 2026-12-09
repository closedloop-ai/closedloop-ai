import { PullRequestState } from "@repo/api/src/types/document";
import {
  SessionArtifactLinkKind,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { SessionPrLifecycleStatus } from "@repo/lib/session-trace/derivation";
import { describe, expect, it } from "vitest";
import type { AgentSessionListRecord } from "./records";
import { toSessionPullRequestProjection } from "./session-pr-status";

function listRecord(overrides: {
  repositoryFullName?: string | null;
  pullRequests?: unknown[];
  artifact: { sourceLinks: unknown[] };
}): AgentSessionListRecord {
  return {
    pullRequests: [],
    repositoryFullName: null,
    ...overrides,
  } as unknown as AgentSessionListRecord;
}

describe("toSessionPullRequestProjection — producer-independent repository identity", () => {
  it("trusts a current PR detail resolved via repositoryFullName when neither side carries a `repository` relation", () => {
    const record = listRecord({
      repositoryFullName: "acme/web",
      artifact: {
        sourceLinks: [
          {
            metadata: {
              linkKind: SessionArtifactLinkKind.SessionPr,
              relationTypes: [SessionPrRelationType.Created],
              repositoryFullName: "acme/web",
              prNumber: 55,
              source: "DETERMINISTIC",
              confidence: 1.0,
              extractorVersion: 1,
            },
            target: {
              branch: {
                currentPullRequestDetail: {
                  number: 55,
                  title: "Trusted via repositoryFullName",
                  prState: PullRequestState.Open,
                  closedAt: null,
                  mergedAt: null,
                  lastVerifiedAt: new Date("2026-05-20T17:09:00.000Z"),
                  isCurrent: true,
                  repositoryFullName: "acme/web",
                },
              },
            },
          },
        ],
      },
    });

    const result = toSessionPullRequestProjection(record);

    expect(result).toEqual({
      prs: [
        {
          num: 55,
          title: "Trusted via repositoryFullName",
          status: SessionPrLifecycleStatus.Open,
        },
      ],
      verifiedMergedCount: 0,
    });
  });

  it("does NOT trust the detail when the repo-less fallback disagrees with the link's declared repository", () => {
    const record = listRecord({
      repositoryFullName: "acme/web",
      artifact: {
        sourceLinks: [
          {
            metadata: {
              linkKind: SessionArtifactLinkKind.SessionPr,
              relationTypes: [SessionPrRelationType.Created],
              repositoryFullName: "acme/web",
              prNumber: 55,
              source: "DETERMINISTIC",
              confidence: 1.0,
              extractorVersion: 1,
            },
            target: {
              branch: {
                currentPullRequestDetail: {
                  number: 55,
                  title: "Wrong-repo detail",
                  prState: PullRequestState.Merged,
                  closedAt: null,
                  mergedAt: new Date("2026-05-20T17:10:00.000Z"),
                  lastVerifiedAt: new Date("2026-05-20T17:09:00.000Z"),
                  isCurrent: true,
                  repositoryFullName: "acme/other",
                },
              },
            },
          },
        ],
      },
    });

    const result = toSessionPullRequestProjection(record);

    expect(result).toEqual({
      prs: [
        {
          num: 55,
          title: "PR #55",
          status: SessionPrLifecycleStatus.Unknown,
        },
      ],
      verifiedMergedCount: 0,
    });
  });
});

describe("toSessionPullRequestProjection — historical pullRequestDetails repo fallback", () => {
  it("resolves a historical PR detail's repo from the BRANCH's repository when the detail itself carries neither, and skips a candidate with no PR number", () => {
    const record = listRecord({
      artifact: {
        sourceLinks: [
          {
            metadata: {
              linkKind: SessionArtifactLinkKind.SessionPr,
              relationTypes: [SessionPrRelationType.Created],
              repositoryFullName: "acme/web",
              prNumber: 77,
              source: "DETERMINISTIC",
              confidence: 1.0,
              extractorVersion: 1,
            },
            target: {
              branch: {
                repository: { fullName: "acme/web" },
                currentPullRequestDetail: null,
              },
              pullRequestDetails: [
                {
                  number: 77,
                  title: null,
                  prState: undefined,
                  closedAt: null,
                  mergedAt: new Date("2026-05-20T17:10:00.000Z"),
                  lastVerifiedAt: new Date("2026-05-20T17:09:00.000Z"),
                  isCurrent: false,
                },
                {
                  number: null,
                  title: "bogus",
                  prState: null,
                  closedAt: null,
                  mergedAt: null,
                  lastVerifiedAt: new Date("2026-05-20T17:09:00.000Z"),
                  isCurrent: false,
                },
              ],
            },
          },
        ],
      },
    });

    const result = toSessionPullRequestProjection(record);

    expect(result).toEqual({
      prs: [
        {
          num: 77,
          title: "PR #77",
          status: SessionPrLifecycleStatus.Merged,
        },
      ],
      verifiedMergedCount: 1,
    });
  });
});

describe("toSessionPullRequestProjection — ISS-4768 phantom-PR admission gate", () => {
  it("drops a legacy blob PR that a link adjudicated as Reviewed rather than Authored", () => {
    const record = listRecord({
      repositoryFullName: "acme/web",
      pullRequests: [
        {
          num: 99,
          title: "Phantom PR",
          status: SessionPrLifecycleStatus.Merged,
        },
      ],
      artifact: {
        sourceLinks: [
          {
            metadata: {
              linkKind: SessionArtifactLinkKind.SessionPr,
              relationTypes: [SessionPrRelationType.Reviewed],
              repositoryFullName: "acme/web",
              prNumber: 99,
              source: "DETERMINISTIC",
              confidence: 1.0,
              extractorVersion: 1,
            },
            target: {
              branch: {
                repository: { fullName: "acme/web" },
                currentPullRequestDetail: null,
              },
            },
          },
        ],
      },
    });

    const result = toSessionPullRequestProjection(record);

    expect(result).toEqual({ prs: [], verifiedMergedCount: 0 });
  });
});
