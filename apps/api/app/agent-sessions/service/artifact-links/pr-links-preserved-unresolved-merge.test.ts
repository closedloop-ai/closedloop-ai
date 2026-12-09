import { LinkType } from "@repo/api/src/types/artifact";
import {
  ArtifactRefMethod,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { describe, expect, it, vi } from "vitest";
import { prLinkUpserts } from "@/__tests__/support/agent-sessions/pr-link-writes.test-helpers";
import { persistSessionPrArtifactLinks } from "./pr-links";
import { sessionPullRequestDetailKey } from "./pull-request-details";

const ORG = "org-1";
const SESSION_ARTIFACT_ID = "session-1";
const REPO = "acme/web";

type PrLinkFindManyArgs = {
  where?: { metadata?: { path?: readonly unknown[] } };
  select?: { metadata?: boolean; branchParticipation?: boolean };
};

function makeTx(findManyImpl: (args: PrLinkFindManyArgs) => Promise<unknown>) {
  const executeRaw = vi.fn().mockResolvedValue(1);
  const tx = {
    $executeRaw: executeRaw,
    $queryRaw: vi.fn().mockResolvedValue([]),
    artifactLink: {
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      findMany: vi.fn().mockImplementation(findManyImpl),
      update: vi.fn().mockResolvedValue({ id: "link-1" }),
    },
    sessionDetail: {
      findUnique: vi.fn().mockResolvedValue({ metadata: null }),
      update: vi.fn().mockResolvedValue({ artifactId: SESSION_ARTIFACT_ID }),
    },
  } as unknown as Parameters<typeof persistSessionPrArtifactLinks>[0];
  return { tx, executeRaw };
}

describe("mergePreservedUnresolvedRef", () => {
  it("merges a preserved unresolved ref's method into a branch group an already-resolved PR ref populated", async () => {
    const { tx, executeRaw } = makeTx((args) => {
      if (args.where?.metadata?.path) {
        return Promise.resolve([]);
      }
      if (args.select?.metadata !== undefined) {
        return Promise.resolve([
          {
            targetId: "branch-1",
            metadata: {
              prRefs: [
                {
                  repositoryFullName: REPO,
                  prNumber: 7,
                  relationTypes: [SessionPrRelationType.Referenced],
                  method: ArtifactRefMethod.PrMentionInProse,
                },
              ],
            },
          },
        ]);
      }
      return Promise.resolve([]);
    });
    const detailMap = new Map([
      [
        sessionPullRequestDetailKey(REPO, 8),
        { prDetailId: "prd-8", branchArtifactId: "branch-1" },
      ],
    ]);

    await persistSessionPrArtifactLinks(
      tx,
      ORG,
      SESSION_ARTIFACT_ID,
      [
        {
          repositoryFullName: REPO,
          prNumber: 8,
          relationType: SessionPrRelationType.Created,
        },
        {
          repositoryFullName: REPO,
          prNumber: 7,
          relationType: SessionPrRelationType.Referenced,
          method: ArtifactRefMethod.PrMentionInProse,
        },
      ],
      detailMap
    );

    expect(prLinkUpserts(executeRaw)).toHaveLength(1);
    const upsertArgs = prLinkUpserts(executeRaw)[0];
    expect(upsertArgs.create).toMatchObject({
      organizationId: ORG,
      sourceId: SESSION_ARTIFACT_ID,
      targetId: "branch-1",
      linkType: LinkType.RelatesTo,
    });
    const prRefs = upsertArgs.create.metadata.prRefs as {
      prNumber: number;
      method?: string;
    }[];
    expect(prRefs).toContainEqual(
      expect.objectContaining({
        prNumber: 7,
        method: ArtifactRefMethod.PrMentionInProse,
      })
    );
    expect(prRefs).toContainEqual(expect.objectContaining({ prNumber: 8 }));
  });

  it("creates a fresh branch group from a preserved unresolved ref alone, keeping a mutually-prose method and dropping a methodless one", async () => {
    const { tx, executeRaw } = makeTx((args) => {
      if (args.where?.metadata?.path) {
        return Promise.resolve([]);
      }
      if (args.select?.metadata !== undefined) {
        return Promise.resolve([
          {
            targetId: "branch-9",
            metadata: {
              prRefs: [
                {
                  repositoryFullName: REPO,
                  prNumber: 9,
                  relationTypes: [SessionPrRelationType.Referenced],
                  method: "legacy_prose_mention",
                },
              ],
            },
          },
          {
            targetId: "branch-10",
            metadata: {
              prRefs: [
                {
                  repositoryFullName: REPO,
                  prNumber: 10,
                  relationTypes: [SessionPrRelationType.Referenced],
                },
              ],
            },
          },
        ]);
      }
      return Promise.resolve([]);
    });

    await persistSessionPrArtifactLinks(
      tx,
      ORG,
      SESSION_ARTIFACT_ID,
      [
        {
          repositoryFullName: REPO,
          prNumber: 9,
          relationType: SessionPrRelationType.Referenced,
          method: ArtifactRefMethod.PrMentionInProse,
        },
        {
          repositoryFullName: REPO,
          prNumber: 10,
          relationType: SessionPrRelationType.Referenced,
        },
      ],
      new Map()
    );

    expect(prLinkUpserts(executeRaw)).toHaveLength(2);
    for (const call of prLinkUpserts(executeRaw)) {
      expect(call.create).toMatchObject({
        organizationId: ORG,
        sourceId: SESSION_ARTIFACT_ID,
        linkType: LinkType.RelatesTo,
      });
    }
    const byTarget = new Map(
      prLinkUpserts(executeRaw).map((call) => [
        call.create.targetId,
        call.create.metadata.prRefs as {
          prNumber: number;
          method?: string;
        }[],
      ])
    );
    const branch9Refs = byTarget.get("branch-9");
    expect(branch9Refs).toContainEqual(
      expect.objectContaining({
        prNumber: 9,
        method: ArtifactRefMethod.PrMentionInProse,
      })
    );
    const branch10Ref = byTarget
      .get("branch-10")
      ?.find((ref) => ref.prNumber === 10);
    expect(branch10Ref).toBeDefined();
    expect(branch10Ref).not.toHaveProperty("method");
  });
});
