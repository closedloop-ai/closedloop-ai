import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";
import {
  ArtifactRefMethod,
  ArtifactRefRelation,
  ArtifactRefTargetKind,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  linkedPrNumbers,
  prRef,
  SESSION_PR_LINK_REPO,
  type SessionPrLinkFixture,
  seedSessionPrLinkFixture,
  sessionPrLinkMetadata,
} from "@/__tests__/support/agent-sessions/session-pr-links.test-harness";
import { autoRollbackTransaction } from "@/__tests__/utils/db-helpers";
import {
  type SessionPullRequestDetailMap,
  sessionPullRequestDetailKey,
} from "./pull-request-details";
import { persistSessionPullRequestArtifactLinks } from "./session-pr-link-persistence";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

describeIfDb("ISS-9859: prRefsPaginated → write-mode derivation", () => {
  it("MERGES a marked continuation part, so page-0 identities survive", () => {
    return autoRollbackTransaction(async () => {
      const fixture = await seedFixture();

      await persistThroughWrapper(fixture, {
        prNumbers: [1, 2],
        chunk: { index: 0, total: 3 },
      });
      expect(await linkedPrNumbers(fixture)).toEqual([1, 2]);

      await persistThroughWrapper(fixture, {
        prNumbers: [3],
        prRefsPaginated: true,
        chunk: { index: 1, total: 3 },
      });

      expect(await linkedPrNumbers(fixture)).toEqual([1, 2, 3]);
    });
  });

  it("falls back to REPLACE when the marker arrives with no chunk marker at all", () => {
    return autoRollbackTransaction(async () => {
      const fixture = await seedFixture();

      await persistThroughWrapper(fixture, {
        prNumbers: [1],
        relationType: SessionPrRelationType.Created,
      });
      await persistThroughWrapper(fixture, {
        prNumbers: [2],
        relationType: SessionPrRelationType.Reviewed,
        prRefsPaginated: true,
      });

      expect(
        (await sessionPrLinkMetadata(fixture, "branch-1")).relationTypes
      ).toEqual([SessionPrRelationType.Reviewed]);
    });
  });

  // ISS-14597
  it("MERGES a later page of paged artifactRefs", () => {
    return autoRollbackTransaction(async () => {
      const fixture = await seedFixture();

      await persistThroughWrapper(fixture, {
        prNumbers: [1, 3],
        artifactRefsPaginated: false,
        chunk: { index: 0, total: 3 },
      });
      await persistThroughWrapper(fixture, {
        prNumbers: [2],
        artifactRefsPaginated: true,
        chunk: { index: 1, total: 3 },
      });

      expect(await linkedPrNumbers(fixture)).toEqual([1, 2, 3]);
    });
  });

  it("REPLACES PR-list page 0 on a later artifactRefs page, keeping the prose refs earlier pages stored", () => {
    return autoRollbackTransaction(async () => {
      const fixture = await seedFixture();

      await persistThroughWrapper(fixture, {
        prNumbers: [1],
        prosePrNumbers: [3],
        relationType: SessionPrRelationType.Created,
      });
      await persistThroughWrapper(fixture, {
        prNumbers: [2],
        relationType: SessionPrRelationType.Reviewed,
        prRefsPaginated: false,
        artifactRefsPaginated: true,
        chunk: { index: 1, total: 3 },
      });

      expect(await linkedPrNumbers(fixture)).toEqual([2, 3]);
      expect(
        (await sessionPrLinkMetadata(fixture, "branch-1")).relationTypes
      ).toEqual([SessionPrRelationType.Reviewed]);
      expect((await sessionPrLinkMetadata(fixture, "branch-2")).prRefs).toEqual(
        [
          expect.objectContaining({
            prNumber: 3,
            method: ArtifactRefMethod.PrMentionInProse,
          }),
        ]
      );
    });
  });

  it("falls back to REPLACE when the marker arrives on chunk 0", () => {
    return autoRollbackTransaction(async () => {
      const fixture = await seedFixture();

      await persistThroughWrapper(fixture, {
        prNumbers: [1],
        relationType: SessionPrRelationType.Created,
      });
      await persistThroughWrapper(fixture, {
        prNumbers: [2],
        relationType: SessionPrRelationType.Reviewed,
        prRefsPaginated: true,
        chunk: { index: 0, total: 2 },
      });

      expect(
        (await sessionPrLinkMetadata(fixture, "branch-1")).relationTypes
      ).toEqual([SessionPrRelationType.Reviewed]);
    });
  });

  it("MERGES a marked part of a sequence longer than 100 parts", () => {
    // ISS-14597: a sequence had at most 100 parts, and a longer one replaced.
    return autoRollbackTransaction(async () => {
      const fixture = await seedFixture();
      const total = 101;

      await persistThroughWrapper(fixture, {
        prNumbers: [1, 3],
        chunk: { index: 0, total },
      });
      await persistThroughWrapper(fixture, {
        prNumbers: [2],
        prRefsPaginated: true,
        chunk: { index: 1, total },
      });

      expect(await linkedPrNumbers(fixture)).toEqual([1, 2, 3]);
    });
  });

  it("falls back to REPLACE when the marked part's index is not below its total", () => {
    return autoRollbackTransaction(async () => {
      const fixture = await seedFixture();

      await persistThroughWrapper(fixture, { prNumbers: [1, 3] });
      await persistThroughWrapper(fixture, {
        prNumbers: [2],
        prRefsPaginated: true,
        chunk: { index: 3, total: 3 },
      });

      expect(await linkedPrNumbers(fixture)).toEqual([2]);
    });
  });

  it("REPLACES page 0 (an explicit false marker) mid-sequence", () => {
    return autoRollbackTransaction(async () => {
      const fixture = await seedFixture();

      await persistThroughWrapper(fixture, {
        prNumbers: [1],
        relationType: SessionPrRelationType.Created,
      });
      await persistThroughWrapper(fixture, {
        prNumbers: [2],
        relationType: SessionPrRelationType.Reviewed,
        prRefsPaginated: false,
        chunk: { index: 1, total: 3 },
      });

      expect(
        (await sessionPrLinkMetadata(fixture, "branch-1")).relationTypes
      ).toEqual([SessionPrRelationType.Reviewed]);
    });
  });

  it("REPLACES a payload with no marker even mid-sequence", () => {
    return autoRollbackTransaction(async () => {
      const fixture = await seedFixture();

      await persistThroughWrapper(fixture, {
        prNumbers: [1],
        relationType: SessionPrRelationType.Created,
      });
      await persistThroughWrapper(fixture, {
        prNumbers: [2],
        relationType: SessionPrRelationType.Reviewed,
        chunk: { index: 1, total: 3 },
      });

      expect(
        (await sessionPrLinkMetadata(fixture, "branch-1")).relationTypes
      ).toEqual([SessionPrRelationType.Reviewed]);
    });
  });

  it("COUNTERFACTUAL: a marked continuation part UNIONS the same two payloads", () => {
    return autoRollbackTransaction(async () => {
      const fixture = await seedFixture();

      await persistThroughWrapper(fixture, {
        prNumbers: [1],
        relationType: SessionPrRelationType.Created,
      });
      await persistThroughWrapper(fixture, {
        prNumbers: [2],
        relationType: SessionPrRelationType.Reviewed,
        prRefsPaginated: true,
        chunk: { index: 1, total: 3 },
      });

      expect(
        (await sessionPrLinkMetadata(fixture, "branch-1")).relationTypes
      ).toEqual([
        SessionPrRelationType.Created,
        SessionPrRelationType.Reviewed,
      ]);
    });
  });
});

function seedFixture(): Promise<SessionPrLinkFixture> {
  return seedSessionPrLinkFixture("iss9859-mode", {
    1: "branch-1",
    2: "branch-1",
    3: "branch-2",
  });
}

function detailMap(fixture: SessionPrLinkFixture): SessionPullRequestDetailMap {
  return new Map(
    [1, 2, 3].map((prNumber) => [
      sessionPullRequestDetailKey(SESSION_PR_LINK_REPO, prNumber),
      {
        prDetailId: `prd-${prNumber}`,
        branchArtifactId:
          prNumber === 3
            ? fixture.branchArtifactIds["branch-2"]
            : fixture.branchArtifactIds["branch-1"],
      },
    ])
  );
}

function persistThroughWrapper(
  fixture: SessionPrLinkFixture,
  payload: {
    prNumbers: number[];
    prosePrNumbers?: number[];
    relationType?: SessionPrRelationType;
    prRefsPaginated?: boolean;
    artifactRefsPaginated?: boolean;
    chunk?: { index: number; total: number };
  }
): Promise<void> {
  const session: SyncedAgentSession = {
    externalSessionId: "sess-iss9859-mode",
    name: "mode derivation",
    status: SESSION_STATUS.ACTIVE,
    harness: "claude",
    cwd: "/tmp/wt",
    model: "claude-opus-4",
    startedAt: "2026-06-10T10:00:00.000Z",
    updatedAt: "2026-06-10T11:00:00.000Z",
    agents: [],
    events: [],
    tokenUsageByModel: [],
    prRefs: payload.prNumbers.map((prNumber) =>
      prRef(prNumber, payload.relationType ?? SessionPrRelationType.Created)
    ),
    ...(payload.prosePrNumbers
      ? {
          artifactRefs: payload.prosePrNumbers.map((prNumber) => ({
            kind: ArtifactRefTargetKind.PullRequest,
            repositoryFullName: SESSION_PR_LINK_REPO,
            prNumber,
            method: ArtifactRefMethod.PrMentionInProse,
            relation: ArtifactRefRelation.Referenced,
          })),
        }
      : {}),
    ...(payload.prRefsPaginated === undefined
      ? {}
      : { prRefsPaginated: payload.prRefsPaginated }),
    ...(payload.artifactRefsPaginated === undefined
      ? {}
      : { artifactRefsPaginated: payload.artifactRefsPaginated }),
    ...(payload.chunk ? { chunk: payload.chunk } : {}),
  };
  return withDb((db) =>
    persistSessionPullRequestArtifactLinks(db, {
      organizationId: fixture.organizationId,
      sessionArtifactId: fixture.sessionArtifactId,
      session,
      pullRequestDetails: detailMap(fixture),
    })
  );
}
