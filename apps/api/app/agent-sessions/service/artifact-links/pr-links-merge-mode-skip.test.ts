import { LinkType } from "@repo/api/src/types/artifact";
import { SessionPrRelationType } from "@repo/api/src/types/session-artifact-link";
import { describe, expect, it, vi } from "vitest";
import { prLinkUpserts } from "@/__tests__/support/agent-sessions/pr-link-writes.test-helpers";
import { persistSessionPrArtifactLinks } from "./pr-links";
import { sessionPullRequestDetailKey } from "./pull-request-details";
import { SessionPrLinkWriteMode } from "./session-pr-link-merge";

const ORG = "org-1";
const SESSION_ARTIFACT_ID = "session-1";
const REPO = "acme/web";

type SqlLike = { sql: string; values: unknown[] };

describe("persistSessionPrArtifactLinks — Merge mode skips prune/retraction", () => {
  it("skips prune and retraction in Merge mode, and folds the stored page-0 identity into this page's slice", async () => {
    const storedLink = {
      targetId: "branch-1",
      metadata: {
        prRefs: [
          {
            repositoryFullName: REPO,
            prNumber: 41,
            relationTypes: [SessionPrRelationType.Created],
          },
        ],
      },
      branchParticipation: null,
      branchParticipationMethod: null,
      branchParticipationObservedAt: null,
    };
    const queryRaw = vi
      .fn()
      .mockImplementation((query: unknown) =>
        Promise.resolve(
          Array.isArray(query) && query.join("").includes("FROM artifact_links")
            ? [storedLink]
            : []
        )
      );
    const executeRaw = vi.fn().mockResolvedValue(1);
    const artifactLinkFindMany = vi.fn().mockResolvedValue([]);
    const tx = {
      $executeRaw: executeRaw,
      $queryRaw: queryRaw,
      artifactLink: {
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        findMany: artifactLinkFindMany,
        update: vi.fn().mockResolvedValue({ id: "link-1" }),
      },
    } as unknown as Parameters<typeof persistSessionPrArtifactLinks>[0];
    const detailMap = new Map([
      [
        sessionPullRequestDetailKey(REPO, 42),
        { prDetailId: "prd-42", branchArtifactId: "branch-1" },
      ],
    ]);

    await persistSessionPrArtifactLinks(
      tx,
      ORG,
      SESSION_ARTIFACT_ID,
      [
        {
          repositoryFullName: REPO,
          prNumber: 42,
          relationType: SessionPrRelationType.Created,
        },
      ],
      detailMap,
      SessionPrLinkWriteMode.Merge
    );

    const pruneQueries = queryRaw.mock.calls.filter(
      (call) =>
        !Array.isArray(call[0]) &&
        (call[0] as SqlLike).sql.includes("FROM branch_materialization_retries")
    );
    expect(pruneQueries).toHaveLength(0);
    expect(artifactLinkFindMany).not.toHaveBeenCalled();

    expect(prLinkUpserts(executeRaw)).toHaveLength(1);
    const upsertArgs = prLinkUpserts(executeRaw)[0];
    expect(upsertArgs.where).toEqual({
      sourceId_targetId_linkType: {
        sourceId: SESSION_ARTIFACT_ID,
        targetId: "branch-1",
        linkType: LinkType.RelatesTo,
      },
    });
    expect(upsertArgs.create).toMatchObject({
      organizationId: ORG,
      sourceId: SESSION_ARTIFACT_ID,
      targetId: "branch-1",
      linkType: LinkType.RelatesTo,
    });
    const prNumbers = (
      upsertArgs.update.metadata.prRefs as { prNumber: number }[]
    ).map((ref) => ref.prNumber);
    expect(prNumbers).toEqual([41, 42]);
  });
});
