import { LinkType } from "@repo/api/src/types/artifact";
import {
  ArtifactRefMethod,
  ArtifactRefRelation,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { describe, expect, it, vi } from "vitest";
import { prLinkUpserts } from "@/__tests__/support/agent-sessions/pr-link-writes.test-helpers";
import type { BranchRefAggregate } from "./branch-ref-aggregate";
import { persistSessionPrArtifactLinks } from "./pr-links";
import { sessionPullRequestDetailKey } from "./pull-request-details";

const ORG = "org-1";
const SESSION_ARTIFACT_ID = "session-1";
const REPO = "acme/web";

function makeTx() {
  const executeRaw = vi.fn().mockResolvedValue(1);
  const tx = {
    $executeRaw: executeRaw,
    $queryRaw: vi.fn().mockResolvedValue([]),
    artifactLink: {
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn().mockResolvedValue({ id: "link-1" }),
    },
    sessionDetail: {
      findUnique: vi.fn().mockResolvedValue({ metadata: null }),
      update: vi.fn().mockResolvedValue({ artifactId: SESSION_ARTIFACT_ID }),
    },
  } as unknown as Parameters<typeof persistSessionPrArtifactLinks>[0];
  return { tx, executeRaw };
}

function prHeadAggregate(prNumber: number): BranchRefAggregate {
  return {
    repositoryFullName: REPO,
    branchName: "feat/head",
    method: "pr_head_ref",
    relation: ArtifactRefRelation.Created,
    branchLifecycleEvents: [],
    pullRequestObserved: true,
    branchRefObserved: false,
    prRefs: [
      {
        repositoryFullName: REPO,
        prNumber,
        relationTypes: [SessionPrRelationType.Created],
      },
    ],
  };
}

describe("aggregatePrRefsByBranch — mergeBranchAssociationInto", () => {
  it("merges a third ref's branch association into one a second ref already set, rather than overwriting it", async () => {
    const { tx, executeRaw } = makeTx();
    const detailMap = new Map([
      [
        sessionPullRequestDetailKey(REPO, 201),
        { prDetailId: "prd-201", branchArtifactId: "branch-1" },
      ],
      [
        sessionPullRequestDetailKey(REPO, 202),
        {
          prDetailId: "prd-202",
          branchArtifactId: "branch-1",
          branchAssociation: prHeadAggregate(501),
        },
      ],
      [
        sessionPullRequestDetailKey(REPO, 203),
        {
          prDetailId: "prd-203",
          branchArtifactId: "branch-1",
          branchAssociation: prHeadAggregate(502),
        },
      ],
    ]);

    await persistSessionPrArtifactLinks(
      tx,
      ORG,
      SESSION_ARTIFACT_ID,
      [
        {
          repositoryFullName: REPO,
          prNumber: 201,
          relationType: SessionPrRelationType.Created,
        },
        {
          repositoryFullName: REPO,
          prNumber: 202,
          relationType: SessionPrRelationType.Created,
        },
        {
          repositoryFullName: REPO,
          prNumber: 203,
          relationType: SessionPrRelationType.Created,
        },
      ],
      detailMap
    );

    expect(prLinkUpserts(executeRaw)).toHaveLength(1);
    const upsertArgs = prLinkUpserts(executeRaw)[0];
    expect(upsertArgs.where).toEqual({
      sourceId_targetId_linkType: {
        sourceId: SESSION_ARTIFACT_ID,
        targetId: "branch-1",
        linkType: LinkType.RelatesTo,
      },
    });
    const written = upsertArgs.create;
    expect(written).toMatchObject({
      organizationId: ORG,
      sourceId: SESSION_ARTIFACT_ID,
      targetId: "branch-1",
      linkType: LinkType.RelatesTo,
    });
    const prNumbers = (written.metadata.prRefs as { prNumber: number }[]).map(
      (ref) => ref.prNumber
    );
    expect(prNumbers).toEqual(expect.arrayContaining([501, 502]));
  });

  it("leaves an existing branch group's association untouched when a later same-branch ref carries none", async () => {
    const { tx, executeRaw } = makeTx();
    const detailMap = new Map([
      [
        sessionPullRequestDetailKey(REPO, 601),
        {
          prDetailId: "prd-601",
          branchArtifactId: "branch-1",
          branchAssociation: prHeadAggregate(701),
        },
      ],
      [
        sessionPullRequestDetailKey(REPO, 602),
        { prDetailId: "prd-602", branchArtifactId: "branch-1" },
      ],
    ]);

    await persistSessionPrArtifactLinks(
      tx,
      ORG,
      SESSION_ARTIFACT_ID,
      [
        {
          repositoryFullName: REPO,
          prNumber: 601,
          relationType: SessionPrRelationType.Created,
        },
        {
          repositoryFullName: REPO,
          prNumber: 602,
          relationType: SessionPrRelationType.Created,
        },
      ],
      detailMap
    );

    expect(prLinkUpserts(executeRaw)).toHaveLength(1);
    const written = prLinkUpserts(executeRaw)[0].create;
    const prNumbers = (written.metadata.prRefs as { prNumber: number }[]).map(
      (ref) => ref.prNumber
    );
    expect(prNumbers).toEqual(expect.arrayContaining([701]));
  });
});

describe("aggregatePrRefsByBranch — first ref for a branch carrying its own association", () => {
  it("seeds the branch group's association from the very first (and only) resolved ref", async () => {
    const { tx, executeRaw } = makeTx();
    const detailMap = new Map([
      [
        sessionPullRequestDetailKey(REPO, 301),
        {
          prDetailId: "prd-301",
          branchArtifactId: "branch-3",
          branchAssociation: prHeadAggregate(701),
        },
      ],
    ]);

    await persistSessionPrArtifactLinks(
      tx,
      ORG,
      SESSION_ARTIFACT_ID,
      [
        {
          repositoryFullName: REPO,
          prNumber: 301,
          relationType: SessionPrRelationType.Created,
        },
      ],
      detailMap
    );

    expect(prLinkUpserts(executeRaw)).toHaveLength(1);
    const upsertArgs = prLinkUpserts(executeRaw)[0];
    expect(upsertArgs.create).toMatchObject({
      organizationId: ORG,
      sourceId: SESSION_ARTIFACT_ID,
      targetId: "branch-3",
      linkType: LinkType.RelatesTo,
    });
    const prNumbers = (
      upsertArgs.create.metadata.prRefs as { prNumber: number }[]
    ).map((ref) => ref.prNumber);
    expect(prNumbers).toEqual(expect.arrayContaining([701]));
    expect(upsertArgs.create.metadata.branchLinked).toBeUndefined();
  });
});

describe("mergeIdentityInto — method precedence across repeat refs for one PR", () => {
  it("pins current behavior; looks odd because a repeat ref for the same PR identity can only ever DELETE the stored method, never assign one — so a PR's method is fixed by whichever ref for it comes first in the payload", async () => {
    const { tx, executeRaw } = makeTx();
    const detailMap = new Map([
      [
        sessionPullRequestDetailKey(REPO, 601),
        { prDetailId: "prd-601", branchArtifactId: "branch-2" },
      ],
    ]);

    await persistSessionPrArtifactLinks(
      tx,
      ORG,
      SESSION_ARTIFACT_ID,
      [
        {
          repositoryFullName: REPO,
          prNumber: 601,
          relationType: SessionPrRelationType.Created,
          method: ArtifactRefMethod.GitCommand,
        },
        {
          repositoryFullName: REPO,
          prNumber: 601,
          relationType: SessionPrRelationType.Reviewed,
          method: ArtifactRefMethod.PrReviewFeedbackCommand,
        },
      ],
      detailMap
    );

    expect(prLinkUpserts(executeRaw)).toHaveLength(1);
    const upsertArgs = prLinkUpserts(executeRaw)[0];
    expect(upsertArgs.create).toMatchObject({
      organizationId: ORG,
      sourceId: SESSION_ARTIFACT_ID,
      targetId: "branch-2",
      linkType: LinkType.RelatesTo,
    });
    const prRefs = upsertArgs.create.metadata.prRefs as {
      prNumber: number;
      method?: string;
      relationTypes: string[];
    }[];
    const ref601 = prRefs.find((ref) => ref.prNumber === 601);
    expect(ref601?.relationTypes.sort()).toEqual(
      [SessionPrRelationType.Created, SessionPrRelationType.Reviewed].sort()
    );
    expect(ref601?.method).toBe(ArtifactRefMethod.GitCommand);
  });

  it("deletes a repeat ref's stored method when the repeat carries none of its own", async () => {
    const { tx, executeRaw } = makeTx();
    const detailMap = new Map([
      [
        sessionPullRequestDetailKey(REPO, 602),
        { prDetailId: "prd-602", branchArtifactId: "branch-2" },
      ],
    ]);

    await persistSessionPrArtifactLinks(
      tx,
      ORG,
      SESSION_ARTIFACT_ID,
      [
        {
          repositoryFullName: REPO,
          prNumber: 602,
          relationType: SessionPrRelationType.Created,
          method: ArtifactRefMethod.GitCommand,
        },
        {
          repositoryFullName: REPO,
          prNumber: 602,
          relationType: SessionPrRelationType.Reviewed,
        },
      ],
      detailMap
    );

    expect(prLinkUpserts(executeRaw)).toHaveLength(1);
    const prRefs = prLinkUpserts(executeRaw)[0].create.metadata.prRefs as {
      prNumber: number;
      method?: string;
    }[];
    const ref602 = prRefs.find((ref) => ref.prNumber === 602);
    expect(ref602?.method).toBeUndefined();
  });
});
