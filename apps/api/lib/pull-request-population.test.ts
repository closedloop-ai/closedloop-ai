import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import { BranchParticipationKind } from "@repo/api/src/types/branch";
import { GitHubPRState } from "@repo/api/src/types/github-status";
import {
  ArtifactRefMethod,
  SessionArtifactLinkKind,
  sessionPrIdentityKey,
} from "@repo/api/src/types/session-artifact-link";
import { Prisma } from "@repo/database";
import { describe, expect, it, vi } from "vitest";
import {
  filterOrgMergedPullRequestDetails,
  isOrgPullRequestMetricDetail,
  type OrgPullRequestMetricDetail,
  orgMergedPullRequestMembershipSql,
  readOrgMergedPullRequestAdmissionByBranchId,
  sessionLinkedPullRequestLinkWhere,
  sessionLinkedPullRequestMembershipSql,
} from "./pull-request-population";
import { sessionBranchPrPopulationLinkWhere } from "./session-pr-links";

describe("sessionLinkedPullRequestLinkWhere", () => {
  it("scopes the link to session sources on the RELATES_TO edge, excluding prose kinds", () => {
    const link = sessionLinkedPullRequestLinkWhere("org-1");
    expect(link.source).toEqual({
      type: ArtifactType.Session,
      organizationId: "org-1",
    });
    expect(link.linkType).toBe(LinkType.RelatesTo);
    expect(link.organizationId).toBe("org-1");
    expect(link.OR).toEqual([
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
        AND: [
          {
            OR: [
              {
                metadata: {
                  path: ["linkKind"],
                  equals: SessionArtifactLinkKind.SessionBranch,
                },
              },
              {
                metadata: {
                  path: ["linkKinds"],
                  array_contains: [SessionArtifactLinkKind.SessionBranch],
                },
              },
            ],
          },
          {
            OR: [
              { metadata: { path: ["method"], equals: Prisma.AnyNull } },
              {
                NOT: {
                  OR: [
                    {
                      metadata: {
                        path: ["method"],
                        equals: ArtifactRefMethod.PrMentionInProse,
                      },
                    },
                    {
                      metadata: {
                        path: ["method"],
                        equals: ArtifactRefMethod.BranchMentionInProse,
                      },
                    },
                  ],
                },
              },
            ],
          },
        ],
      },
    ]);
  });
});

describe("orgMergedPullRequestMembershipSql", () => {
  it("mirrors exact session-to-PR admission over the p alias", () => {
    const sql = orgMergedPullRequestMembershipSql("org-1");
    const text = sql.sql;
    expect(text).toContain("p.last_verified_at IS NOT NULL");
    expect(text).toContain("al.organization_id =");
    expect(text).toContain("sa.organization_id =");
    expect(text).toContain("al.target_id = p.branch_artifact_id");
    expect(text).toContain("FROM github_installation_repositories");
    expect(text).toContain("jsonb_array_elements(CASE");
    expect(text).toContain("jsonb_typeof(al.metadata) = 'object'");
    expect(text).toContain("IS DISTINCT FROM 'array'");
    expect(text).toContain("p.number::text");
    expect(text).not.toContain("::int");
    expect(text).toContain(
      "sibling_pr.branch_artifact_id = p.branch_artifact_id"
    );
    expect(text).toContain("REGEXP_REPLACE");
    expect(text).toContain("SELECT pr_repository.full_name");
    expect(text).toContain("BTRIM(COALESCE(");
    expect(sql.values).toEqual(
      expect.arrayContaining(["^/+", "/+$", "%.git", 4])
    );
    expect(text).not.toContain("fetch_mechanism");
    expect(text).not.toContain("fetch_credential_type");
    expect(text).not.toContain("github_id");
    expect(sql.values).toEqual(
      expect.arrayContaining([
        "org-1",
        LinkType.RelatesTo,
        ArtifactType.Session,
        SessionArtifactLinkKind.SessionPr,
        JSON.stringify([SessionArtifactLinkKind.SessionPrSet]),
        SessionArtifactLinkKind.SessionPrProse,
        SessionArtifactLinkKind.SessionBranch,
        ArtifactRefMethod.PrMentionInProse,
        ArtifactRefMethod.BranchMentionInProse,
      ])
    );
  });

  it("is the census linkage predicate plus the verification clause", () => {
    const merged = orgMergedPullRequestMembershipSql("org-1").sql;
    const linked = sessionLinkedPullRequestMembershipSql("org-1").sql;

    expect(merged).toContain(linked);
    expect(linked).not.toContain("p.last_verified_at IS NOT NULL");
    expect(linked).toContain("jsonb_typeof(al.metadata) = 'object'");
    expect(linked).toContain("p.number::text");
  });
});

describe("org merged pull request admission helpers", () => {
  it("admits exact PR identities without admitting a reused branch sibling", () => {
    const admitted = detail({ id: "admitted", number: 1 });
    const unlinkedSibling = detail({ id: "unlinked", number: 2 });
    const closed = detail({
      id: "closed",
      number: 3,
      prState: GitHubPRState.Closed,
      mergedAt: null,
    });
    const admissionByBranchId = new Map([
      [
        "branch-1",
        {
          exactIdentities: new Set([
            sessionPrIdentityKey("closedloop-ai/closedloop-ai", 1),
            sessionPrIdentityKey("closedloop-ai/closedloop-ai", 3),
          ]),
          legacyUniqueFallback: true,
          tierTwoUniqueBranchFallback: false,
          branchEvidence: false,
          pullRequestCount: 3,
        },
      ],
    ]);

    expect(
      filterOrgMergedPullRequestDetails(
        [admitted, unlinkedSibling, closed],
        admissionByBranchId
      )
    ).toEqual([admitted]);
    expect(isOrgPullRequestMetricDetail(closed, admissionByBranchId)).toBe(
      true
    );
  });

  it("matches repository identity through canonical normalization", () => {
    const admitted = detail({ id: "admitted", number: 7 });
    const admissionByBranchId = new Map([
      [
        "branch-1",
        {
          exactIdentities: new Set([
            sessionPrIdentityKey("/ClosedLoop-AI/ClosedLoop-AI.git/", 7),
          ]),
          legacyUniqueFallback: false,
          tierTwoUniqueBranchFallback: false,
          branchEvidence: false,
          pullRequestCount: 1,
        },
      ],
    ]);

    expect(
      filterOrgMergedPullRequestDetails([admitted], admissionByBranchId)
    ).toEqual([admitted]);
  });

  it("keeps the legacy fallback unique to one-PR branches", () => {
    const onlyPullRequest = detail({
      branchArtifact: {
        id: "legacy-branch",
        _count: { pullRequestDetails: 1 },
      },
    });
    const reusedBranchPullRequest = detail({
      branchArtifact: {
        id: "reused-branch",
        _count: { pullRequestDetails: 2 },
      },
    });
    const admissionByBranchId = new Map([
      [
        "legacy-branch",
        {
          exactIdentities: new Set<string>(),
          legacyUniqueFallback: true,
          tierTwoUniqueBranchFallback: false,
          branchEvidence: false,
          pullRequestCount: 1,
        },
      ],
      [
        "reused-branch",
        {
          exactIdentities: new Set<string>(),
          legacyUniqueFallback: true,
          tierTwoUniqueBranchFallback: false,
          branchEvidence: false,
          pullRequestCount: 2,
        },
      ],
    ]);

    expect(
      filterOrgMergedPullRequestDetails(
        [onlyPullRequest, reusedBranchPullRequest],
        admissionByBranchId
      )
    ).toEqual([onlyPullRequest]);
  });

  it("admits repository-less tier-two rows only through a unique command-linked branch", () => {
    const admitted = detail({
      id: "tier-two",
      repositoryId: null,
      repository: null,
    });
    const installed = detail({
      id: "installed",
      branchArtifact: {
        id: "installed-branch",
        _count: { pullRequestDetails: 1 },
      },
    });
    const reused = detail({
      id: "reused",
      repositoryId: null,
      repository: null,
      branchArtifact: {
        id: "reused-branch",
        _count: { pullRequestDetails: 2 },
      },
    });
    const admissionByBranchId = new Map([
      [
        "branch-1",
        {
          exactIdentities: new Set<string>(),
          legacyUniqueFallback: false,
          tierTwoUniqueBranchFallback: true,
          branchEvidence: true,
          pullRequestCount: 1,
        },
      ],
      [
        "installed-branch",
        {
          exactIdentities: new Set<string>(),
          legacyUniqueFallback: false,
          tierTwoUniqueBranchFallback: true,
          branchEvidence: true,
          pullRequestCount: 1,
        },
      ],
      [
        "reused-branch",
        {
          exactIdentities: new Set<string>(),
          legacyUniqueFallback: false,
          tierTwoUniqueBranchFallback: true,
          branchEvidence: true,
          pullRequestCount: 2,
        },
      ],
    ]);

    expect(
      filterOrgMergedPullRequestDetails(
        [admitted, installed, reused],
        admissionByBranchId
      )
    ).toEqual([admitted]);
  });

  it("guards link metadata on the branch arm, not only the session-to-PR arm", () => {
    const text = sessionLinkedPullRequestMembershipSql("org-1").sql;

    for (const alias of ["al.metadata", "branch_link.metadata"]) {
      expect(text).toContain(`jsonb_typeof(${alias}) = 'object'`);
      expect(text).toContain(`jsonb_typeof(${alias}->'linkKinds') = 'array'`);
      expect(text).toContain(`jsonb_typeof(${alias}->'prRefs') = 'array'`);
      expect(text).toContain(`jsonb_typeof(${alias}->'prNumber') = 'number'`);
    }
    expect(text).toContain("jsonb_typeof(branch_link.metadata->'method')");
    expect(text).not.toContain("jsonb_typeof(al.metadata->'method')");
  });

  it("reads Metric session-to-PR links and builds the shared admission index", async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        targetId: "branch-1",
        metadata: {
          linkKind: SessionArtifactLinkKind.SessionPr,
          repositoryFullName: "closedloop-ai/closedloop-ai",
          prNumber: 7,
        },
      },
      {
        targetId: "branch-1",
        branchParticipation: BranchParticipationKind.Wrote,
        metadata: {
          linkKind: SessionArtifactLinkKind.SessionBranch,
          linkKinds: [SessionArtifactLinkKind.SessionBranch],
        },
      },
    ]);

    const admissionByBranchId =
      await readOrgMergedPullRequestAdmissionByBranchId(
        { artifactLink: { findMany } } as unknown as Parameters<
          typeof readOrgMergedPullRequestAdmissionByBranchId
        >[0],
        "org-1",
        [
          {
            branchArtifact: {
              id: "branch-1",
              _count: { pullRequestDetails: 1 },
            },
          },
        ]
      );

    expect(findMany).toHaveBeenCalledWith({
      where: {
        targetId: { in: ["branch-1"] },
        OR: [
          sessionLinkedPullRequestLinkWhere("org-1"),
          {
            organizationId: "org-1",
            ...sessionBranchPrPopulationLinkWhere(),
            source: { type: ArtifactType.Session, organizationId: "org-1" },
          },
        ],
      },
      select: { targetId: true, metadata: true, branchParticipation: true },
    });
    expect(
      admissionByBranchId
        .get("branch-1")
        ?.exactIdentities.has(
          sessionPrIdentityKey("closedloop-ai/closedloop-ai", 7)
        )
    ).toBe(true);
    expect(
      admissionByBranchId.get("branch-1")?.tierTwoUniqueBranchFallback
    ).toBe(true);
  });
});

function detail(
  overrides: Partial<OrgPullRequestMetricDetail & { id: string }> = {}
): OrgPullRequestMetricDetail & { id: string } {
  return { ...baseDetail(), ...overrides };
}

function baseDetail(): OrgPullRequestMetricDetail & { id: string } {
  return {
    id: "pr-1",
    number: 1,
    prState: GitHubPRState.Merged,
    mergedAt: new Date("2026-08-01T00:00:00.000Z"),
    lastVerifiedAt: new Date("2026-08-01T01:00:00.000Z"),
    repositoryId: "repo-1",
    repositoryFullName: "closedloop-ai/closedloop-ai",
    repository: { fullName: "closedloop-ai/closedloop-ai" },
    branchArtifact: {
      id: "branch-1",
      _count: { pullRequestDetails: 1 },
    },
  };
}
