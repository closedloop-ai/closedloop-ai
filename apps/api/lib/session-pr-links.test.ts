import { LinkType } from "@repo/api/src/types/artifact";
import { BranchParticipationKind } from "@repo/api/src/types/branch";
import { GitHubPRState } from "@repo/api/src/types/github";
import {
  ArtifactRefMethod,
  SessionArtifactLinkKind,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { describe, expect, it } from "vitest";
import {
  buildSessionPrAdmissionIndex,
  isNonProseSessionBranchLink,
  linkDeclaresAdmittedPr,
  MergedPrBranchAdmissionKind,
  mergedPrLinkedBranches,
  SessionPrLinkAudience,
  sessionPrLinkWhere,
} from "./session-pr-links";

describe("delivery Branch admission metadata", () => {
  const detail = {
    number: 7,
    prState: GitHubPRState.Merged,
    mergedAt: new Date("2026-07-15T12:00:00.000Z"),
    isCurrent: true,
    lastVerifiedAt: new Date("2026-07-15T11:00:00.000Z"),
    repositoryId: "repo-1",
    repositoryFullName: "acme/repo",
    repository: { fullName: "acme/repo" },
    branchArtifact: {
      id: "branch-1",
      _count: { pullRequestDetails: 1 },
    },
  };

  it("allows unique-Branch fallback only for valid legacy metadata", () => {
    const index = buildSessionPrAdmissionIndex(
      [
        {
          targetId: "branch-1",
          metadata: { linkKind: SessionArtifactLinkKind.SessionPr },
        },
      ],
      new Map([["branch-1", 1]])
    );

    expect(mergedPrLinkedBranches(detail, index)).toEqual([
      {
        branchArtifactId: "branch-1",
        admissionKind: MergedPrBranchAdmissionKind.LegacyUniqueBranch,
        prIdentity: null,
      },
    ]);
  });

  it("admits a unique repository-less branch through command-derived tier-two evidence", () => {
    const index = buildSessionPrAdmissionIndex(
      [
        {
          targetId: "branch-1",
          branchParticipation: BranchParticipationKind.Wrote,
          metadata: {
            linkKind: SessionArtifactLinkKind.SessionBranch,
            linkKinds: [SessionArtifactLinkKind.SessionBranch],
          },
        },
      ],
      new Map([["branch-1", 1]])
    );

    expect(
      mergedPrLinkedBranches({ ...detail, repositoryId: null }, index)
    ).toEqual([
      {
        branchArtifactId: "branch-1",
        admissionKind: MergedPrBranchAdmissionKind.TierTwoUniqueBranch,
        prIdentity: null,
      },
    ]);
    expect(mergedPrLinkedBranches(detail, index)).toEqual([]);
    const reusedBranchIndex = buildSessionPrAdmissionIndex(
      [
        {
          targetId: "branch-1",
          branchParticipation: BranchParticipationKind.Wrote,
          metadata: {
            linkKind: SessionArtifactLinkKind.SessionBranch,
            linkKinds: [SessionArtifactLinkKind.SessionBranch],
          },
        },
      ],
      new Map([["branch-1", 2]])
    );
    expect(
      mergedPrLinkedBranches(
        { ...detail, repositoryId: null },
        reusedBranchIndex
      )
    ).toEqual([]);
  });

  it("does not admit tier-two branch evidence from prose or review-only links", () => {
    const index = buildSessionPrAdmissionIndex(
      [
        {
          targetId: "branch-1",
          branchParticipation: BranchParticipationKind.Reviewed,
          metadata: {
            linkKind: SessionArtifactLinkKind.SessionBranch,
            linkKinds: [SessionArtifactLinkKind.SessionBranch],
          },
        },
        {
          targetId: "branch-2",
          metadata: {
            linkKind: SessionArtifactLinkKind.SessionBranch,
            method: ArtifactRefMethod.BranchMentionInProse,
          },
        },
      ],
      new Map([
        ["branch-1", 1],
        ["branch-2", 1],
      ])
    );

    expect(
      mergedPrLinkedBranches({ ...detail, repositoryId: null }, index)
    ).toEqual([]);
    expect(
      mergedPrLinkedBranches(
        {
          ...detail,
          repositoryId: null,
          branchArtifact: {
            id: "branch-2",
            _count: { pullRequestDetails: 1 },
          },
        },
        index
      )
    ).toEqual([]);
  });

  it.each([
    [
      "canonical empty",
      { linkKind: SessionArtifactLinkKind.SessionPr, prRefs: [] },
    ],
    [
      "stale scalar plus empty",
      {
        linkKind: SessionArtifactLinkKind.SessionPr,
        repositoryFullName: "stale/repo",
        prNumber: 99,
        prRefs: [],
      },
    ],
    [
      "malformed",
      { linkKind: SessionArtifactLinkKind.SessionPr, prRefs: "bad" },
    ],
    [
      "set marker without array",
      {
        linkKind: SessionArtifactLinkKind.SessionBranch,
        linkKinds: [SessionArtifactLinkKind.SessionPrSet],
      },
    ],
  ])("fails closed for %s", (_label, metadata) => {
    const index = buildSessionPrAdmissionIndex(
      [{ targetId: "branch-1", metadata }],
      new Map([["branch-1", 1]])
    );

    expect(mergedPrLinkedBranches(detail, index)).toEqual([]);
  });

  it("admits a branch from metadata holding more refs than the retired cap", () => {
    const index = buildSessionPrAdmissionIndex(
      [
        {
          targetId: "branch-1",
          metadata: {
            linkKind: SessionArtifactLinkKind.SessionPr,
            prRefs: Array.from({ length: 501 }, (_unused, offset) => ({
              repositoryFullName: "acme/repo",
              prNumber: offset + 1,
              relationTypes: [],
            })),
          },
        },
      ],
      new Map([["branch-1", 1]])
    );

    expect(mergedPrLinkedBranches(detail, index)).toEqual([
      {
        branchArtifactId: "branch-1",
        admissionKind: MergedPrBranchAdmissionKind.ExactIdentity,
        prIdentity: "acme/repo#7",
      },
    ]);
  });

  it("admits a link carrying more refs than the retired read bound (ISS-8064)", () => {
    const prRefs = Array.from({ length: 501 }, (_, index) => ({
      repositoryFullName: "acme/repo",
      prNumber: index + 1,
      relationTypes: [],
    }));

    const index = buildSessionPrAdmissionIndex(
      [
        {
          targetId: "branch-1",
          metadata: { linkKind: SessionArtifactLinkKind.SessionPr, prRefs },
        },
      ],
      new Map([["branch-1", 1]])
    );

    expect(mergedPrLinkedBranches(detail, index)).not.toEqual([]);
    expect(mergedPrLinkedBranches(detail, index)).toHaveLength(1);
  });
});

describe("branch-evidence admission (ISS-7905)", () => {
  function detailOn(
    branchId: string,
    number: number,
    prCount: number,
    repositoryId: string | null = "repo-1"
  ) {
    return {
      number,
      prState: GitHubPRState.Merged,
      mergedAt: new Date("2026-07-15T12:00:00.000Z"),
      isCurrent: true,
      lastVerifiedAt: new Date("2026-07-15T11:00:00.000Z"),
      repositoryId,
      repositoryFullName: "acme/repo",
      repository: repositoryId === null ? null : { fullName: "acme/repo" },
      branchArtifact: {
        id: branchId,
        _count: { pullRequestDetails: prCount },
      },
    };
  }

  function indexFor(metadata: unknown, branchId = "branch-1", prCount = 2) {
    return buildSessionPrAdmissionIndex(
      [{ targetId: branchId, metadata }],
      new Map([[branchId, prCount]])
    );
  }

  const branchLink = {
    linkKind: SessionArtifactLinkKind.SessionBranch,
    linkKinds: [SessionArtifactLinkKind.SessionBranch],
  };

  it("admits a repository-less unique branch on a non-prose session→branch link", () => {
    expect(
      mergedPrLinkedBranches(
        detailOn("branch-1", 7, 1, null),
        indexFor(branchLink, "branch-1", 1)
      )
    ).toEqual([
      {
        admissionKind: MergedPrBranchAdmissionKind.TierTwoUniqueBranch,
        branchArtifactId: "branch-1",
        prIdentity: null,
      },
    ]);
  });

  it("does NOT admit on a prose-derived session→branch link", () => {
    expect(
      mergedPrLinkedBranches(
        detailOn("branch-1", 7, 2),
        indexFor({ ...branchLink, method: ArtifactRefMethod.PrMentionInProse })
      )
    ).toEqual([]);
  });

  it("keeps per-PR admission governing when the branch names a PR (ISS-8265)", () => {
    const index = buildSessionPrAdmissionIndex(
      [
        { targetId: "branch-1", metadata: branchLink },
        {
          targetId: "branch-1",
          metadata: {
            linkKind: SessionArtifactLinkKind.SessionPr,
            prRefs: [
              {
                repositoryFullName: "acme/repo",
                prNumber: 7,
                relationTypes: [SessionPrRelationType.Created],
              },
            ],
          },
        },
      ],
      new Map([["branch-1", 2]])
    );

    expect(mergedPrLinkedBranches(detailOn("branch-1", 7, 2), index)).toEqual([
      {
        admissionKind: MergedPrBranchAdmissionKind.ExactIdentity,
        branchArtifactId: "branch-1",
        prIdentity: "acme/repo#7",
      },
    ]);
    expect(mergedPrLinkedBranches(detailOn("branch-1", 9, 2), index)).toEqual(
      []
    );
  });

  it("still fails closed on invalid identity metadata", () => {
    expect(
      isNonProseSessionBranchLink({
        linkKind: SessionArtifactLinkKind.SessionBranch,
        linkKinds: [SessionArtifactLinkKind.SessionPrSet],
      })
    ).toBe(false);
    expect(isNonProseSessionBranchLink(branchLink)).toBe(true);
  });

  it("mirrors the arm on the LINK side so the coverage probe agrees", () => {
    const admitted = {
      identities: new Set<string>(),
      legacyUniqueFallback: true,
      tierTwoUniqueBranchFallback: true,
    };

    expect(linkDeclaresAdmittedPr(branchLink, admitted)).toBe(true);
    expect(
      linkDeclaresAdmittedPr(
        { ...branchLink, method: ArtifactRefMethod.BranchMentionInProse },
        admitted
      )
    ).toBe(false);
    expect(
      linkDeclaresAdmittedPr(branchLink, {
        identities: new Set(["acme/repo#7"]),
        legacyUniqueFallback: false,
        tierTwoUniqueBranchFallback: false,
      })
    ).toBe(false);
  });
});

describe("sessionPrLinkWhere", () => {
  it("selects legacy single-PR and canonical multi-PR links for metrics", () => {
    expect(sessionPrLinkWhere(SessionPrLinkAudience.Metric)).toEqual({
      linkType: LinkType.RelatesTo,
      OR: [
        {
          metadata: {
            path: ["linkKind"],
            equals: SessionArtifactLinkKind.SessionPr,
          },
        },
        {
          metadata: {
            path: ["linkKinds"],
            array_contains: [SessionArtifactLinkKind.SessionPrSet],
          },
        },
      ],
    });
  });

  it("adds BOTH prose arms for the evidence audience (ISS-5823)", () => {
    expect(sessionPrLinkWhere(SessionPrLinkAudience.Evidence)).toEqual({
      linkType: LinkType.RelatesTo,
      OR: [
        {
          metadata: {
            path: ["linkKind"],
            equals: SessionArtifactLinkKind.SessionPr,
          },
        },
        {
          metadata: {
            path: ["linkKinds"],
            array_contains: [SessionArtifactLinkKind.SessionPrSet],
          },
        },
        {
          metadata: {
            path: ["linkKind"],
            equals: SessionArtifactLinkKind.SessionPrProse,
          },
        },
        {
          metadata: {
            path: ["linkKinds"],
            array_contains: [SessionArtifactLinkKind.SessionPrProse],
          },
        },
      ],
    });
  });

  it("keeps the two audiences different, and only by the prose arms", () => {
    const metric = sessionPrLinkWhere(SessionPrLinkAudience.Metric);
    const evidence = sessionPrLinkWhere(SessionPrLinkAudience.Evidence);

    expect(evidence).not.toEqual(metric);
    expect(evidence.OR).toEqual([
      ...(metric.OR ?? []),
      ...evidence.OR!.slice(2),
    ]);
  });
});

describe("mergedPrLinkedBranches — the admitting identity (ISS-7705)", () => {
  const detail = {
    number: 7,
    prState: GitHubPRState.Merged,
    mergedAt: new Date("2026-07-15T12:00:00.000Z"),
    isCurrent: true,
    lastVerifiedAt: new Date("2026-07-15T11:00:00.000Z"),
    repositoryFullName: "acme/repo",
    repository: { fullName: "acme/repo" },
    branchArtifact: { id: "branch-reused", _count: { pullRequestDetails: 2 } },
  };

  it("reports WHICH PR identity admitted the branch, not just the branch", () => {
    const index = buildSessionPrAdmissionIndex(
      [
        {
          targetId: "branch-reused",
          metadata: {
            linkKind: SessionArtifactLinkKind.SessionPr,
            prRefs: [
              {
                repositoryFullName: "acme/repo",
                prNumber: 7,
                relationTypes: [],
              },
              {
                repositoryFullName: "acme/repo",
                prNumber: 8,
                relationTypes: [],
              },
            ],
          },
        },
      ],
      new Map([["branch-reused", 2]])
    );

    expect(mergedPrLinkedBranches(detail, index)).toEqual([
      {
        branchArtifactId: "branch-reused",
        admissionKind: MergedPrBranchAdmissionKind.ExactIdentity,
        prIdentity: "acme/repo#7",
      },
    ]);
  });

  it("admits a PR-derived Branch link by exact identity, not branch fallback", () => {
    const index = buildSessionPrAdmissionIndex(
      [
        {
          targetId: "branch-reused",
          branchParticipation: BranchParticipationKind.Wrote,
          metadata: {
            linkKind: SessionArtifactLinkKind.SessionPr,
            linkKinds: [
              SessionArtifactLinkKind.SessionBranch,
              SessionArtifactLinkKind.SessionPr,
            ],
            branchName: "feat/reused",
            branchRepositoryFullName: "acme/repo",
            repositoryFullName: "acme/repo",
            prNumber: 7,
            prRefs: [
              {
                repositoryFullName: "acme/repo",
                prNumber: 7,
                relationTypes: [SessionPrRelationType.Created],
              },
            ],
          },
        },
      ],
      new Map([["branch-reused", 2]])
    );

    expect(mergedPrLinkedBranches(detail, index)).toEqual([
      {
        branchArtifactId: "branch-reused",
        admissionKind: MergedPrBranchAdmissionKind.ExactIdentity,
        prIdentity: "acme/repo#7",
      },
    ]);
    expect(
      mergedPrLinkedBranches(
        {
          ...detail,
          number: 9,
        },
        index
      )
    ).toEqual([]);
  });
});

describe("linkDeclaresAdmittedPr — the link-side mirror (ISS-7705)", () => {
  const admittedSeven = {
    identities: new Set(["acme/repo#7"]),
    legacyUniqueFallback: false,
    tierTwoUniqueBranchFallback: false,
  };

  it("does NOT admit on prose-derived evidence, matching the branch side (ISS-5823)", () => {
    expect(
      linkDeclaresAdmittedPr(
        {
          linkKind: SessionArtifactLinkKind.SessionPr,
          prRefs: [
            {
              repositoryFullName: "acme/repo",
              prNumber: 7,
              relationTypes: [],
              method: ArtifactRefMethod.PrMentionInProse,
            },
          ],
        },
        admittedSeven
      )
    ).toBe(false);
  });

  it("still admits a ref carrying no method at all", () => {
    expect(
      linkDeclaresAdmittedPr(
        {
          linkKind: SessionArtifactLinkKind.SessionPr,
          prRefs: [
            { repositoryFullName: "acme/repo", prNumber: 7, relationTypes: [] },
          ],
        },
        admittedSeven
      )
    ).toBe(true);
  });

  it("admits a link declaring the admitted PR", () => {
    expect(
      linkDeclaresAdmittedPr(
        {
          linkKind: SessionArtifactLinkKind.SessionPr,
          prRefs: [
            { repositoryFullName: "acme/repo", prNumber: 7, relationTypes: [] },
          ],
        },
        admittedSeven
      )
    ).toBe(true);
  });

  it("rejects a link declaring a DIFFERENT PR on the same reused branch", () => {
    expect(
      linkDeclaresAdmittedPr(
        {
          linkKind: SessionArtifactLinkKind.SessionPr,
          prRefs: [
            { repositoryFullName: "acme/repo", prNumber: 8, relationTypes: [] },
          ],
        },
        admittedSeven
      )
    ).toBe(false);
  });

  it("admits a legacy fallback link only when the branch was admitted that way", () => {
    const legacyMetadata = { linkKind: SessionArtifactLinkKind.SessionPr };

    expect(
      linkDeclaresAdmittedPr(legacyMetadata, {
        identities: new Set<string>(),
        legacyUniqueFallback: true,
        tierTwoUniqueBranchFallback: false,
      })
    ).toBe(true);
    expect(linkDeclaresAdmittedPr(legacyMetadata, admittedSeven)).toBe(false);
  });

  it("admits a tier-two fallback link only when the branch was admitted that way", () => {
    const branchMetadata = {
      linkKind: SessionArtifactLinkKind.SessionBranch,
      linkKinds: [SessionArtifactLinkKind.SessionBranch],
    };
    const admittedByTierTwoBranch = {
      identities: new Set<string>(),
      legacyUniqueFallback: false,
      tierTwoUniqueBranchFallback: true,
    };

    expect(
      linkDeclaresAdmittedPr(
        branchMetadata,
        admittedByTierTwoBranch,
        BranchParticipationKind.Wrote
      )
    ).toBe(true);
    expect(
      linkDeclaresAdmittedPr(
        { ...branchMetadata, method: ArtifactRefMethod.BranchMentionInProse },
        admittedByTierTwoBranch,
        BranchParticipationKind.Wrote
      )
    ).toBe(false);
    expect(
      linkDeclaresAdmittedPr(
        { linkKind: SessionArtifactLinkKind.SessionPr },
        admittedByTierTwoBranch
      )
    ).toBe(false);
  });

  it("rejects every link for a branch that was never admitted", () => {
    expect(
      linkDeclaresAdmittedPr(
        { linkKind: SessionArtifactLinkKind.SessionPr },
        undefined
      )
    ).toBe(false);
  });
});
