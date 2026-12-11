import { LinkType } from "@repo/api/src/types/artifact";
import {
  BranchLifecycleBoundaryKind,
  BranchParticipationKind,
} from "@repo/api/src/types/branch";
import {
  ArtifactRefMethod,
  ArtifactRefRelation,
  SessionArtifactLinkKind,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { ArtifactType, type Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import { decodePrLinkRows } from "@/__tests__/support/agent-sessions/pr-link-writes.test-helpers";
import {
  persistSessionPrLinks,
  prRef,
  SESSION_PR_LINK_REPO,
  type SessionPrLinkBranch,
  type SessionPrLinkFixture,
  seedSessionPrLinkFixture,
  sessionPrLinkRow,
} from "@/__tests__/support/agent-sessions/session-pr-links.test-harness";
import { autoRollbackTransaction } from "@/__tests__/utils/db-helpers";
import { enqueueBranchMaterializationRetriesTx } from "./branch-materialization-retry";
import type { BranchRefAggregate } from "./branch-ref-aggregate";
import { persistSessionPrArtifactLinks } from "./pr-links";
import { SessionPrLinkWriteMode } from "./session-pr-link-merge";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

const OBSERVED_AT = "2026-08-25T12:34:00.000Z";

const BRANCH_NAMES: Record<SessionPrLinkBranch, string> = {
  "branch-1": "feat/one",
  "branch-2": "feat/two",
};

describeIfDb("ISS-11609: session PR-link batched write", () => {
  it("writes every PR-head edge and clears each branch's retry row", () => {
    return autoRollbackTransaction(async () => {
      const fixture = await seedSessionPrLinkFixture("batched-write", {
        1: "branch-1",
        2: "branch-2",
      });
      attachPrHeadAssociations(fixture, { 1: "branch-1", 2: "branch-2" });
      await seedRetryRows(fixture, ["branch-1", "branch-2"]);
      expect(await retryBranchNames(fixture)).toEqual(["feat/one", "feat/two"]);

      await persistSessionPrLinks(fixture, [prRef(1), prRef(2)]);

      for (const [prNumber, branch] of [
        [1, "branch-1"],
        [2, "branch-2"],
      ] as const) {
        const row = await sessionPrLinkRow(fixture, branch);
        expect(row.branchParticipation).toBe(BranchParticipationKind.Wrote);
        expect(row.metadata).toMatchObject({
          linkKinds: expect.arrayContaining([
            SessionArtifactLinkKind.SessionBranch,
            SessionArtifactLinkKind.SessionPr,
          ]),
          prRefs: [
            expect.objectContaining({
              prNumber,
              repositoryFullName: SESSION_PR_LINK_REPO,
            }),
          ],
          branchName: BRANCH_NAMES[branch],
        });
      }
      expect(await retryBranchNames(fixture)).toEqual([]);
    });
  });

  it("persists the same complete rows as the per-edge Prisma writer", () => {
    return autoRollbackTransaction(async () => {
      const fixture = await seedSessionPrLinkFixture("batched-oracle", {
        1: "branch-1",
        2: "branch-2",
      });
      attachPrHeadAssociations(fixture, { 1: "branch-1" });
      const recorded: unknown[][] = [];

      await withDb((db) =>
        persistSessionPrArtifactLinks(
          recordExecuteRaw(db, recorded),
          fixture.organizationId,
          fixture.sessionArtifactId,
          [prRef(1), prRef(2)],
          fixture.detailMap
        )
      );

      const written = recorded.flatMap(decodePrLinkRows);
      expect(written).toHaveLength(2);
      const oracleSessionId = await withDb(async (db) => {
        const session = await db.artifact.create({
          data: {
            organizationId: fixture.organizationId,
            type: ArtifactType.SESSION,
            name: "session-batched-oracle",
            status: SESSION_STATUS.ACTIVE,
          },
          select: { id: true },
        });
        for (const row of written) {
          const data = {
            metadata: row.metadata as Prisma.InputJsonObject,
            branchParticipation: row.branchParticipation,
            branchParticipationMethod: row.branchParticipationMethod,
            branchParticipationObservedAt: row.branchParticipationObservedAt,
          };
          await db.artifactLink.upsert({
            where: {
              sourceId_targetId_linkType: {
                sourceId: session.id,
                targetId: row.targetId,
                linkType: LinkType.RelatesTo,
              },
            },
            create: {
              organizationId: fixture.organizationId,
              sourceId: session.id,
              targetId: row.targetId,
              linkType: LinkType.RelatesTo,
              ...data,
            },
            update: data,
            select: { id: true },
          });
        }
        return session.id;
      });

      const actual = await persistedRows(fixture, fixture.sessionArtifactId);
      const expected = await persistedRows(fixture, oracleSessionId);
      expect(actual).toHaveLength(2);
      expect(actual).toEqual(expected);
      const [headEdge, prOnlyEdge] = actual;
      expect(headEdge?.branchParticipationMethod).toBe(
        ArtifactRefMethod.PrCreateOutput
      );
      expect(headEdge?.branchParticipationObservedAt).toEqual(
        new Date(OBSERVED_AT)
      );
      expect(prOnlyEdge?.branchParticipation).toBeNull();
      expect(prOnlyEdge?.branchParticipationMethod).toBeNull();
      expect(prOnlyEdge?.branchParticipationObservedAt).toBeNull();
    });
  });

  it("leaves a retry row for a branch a continuation part does not write", () => {
    return autoRollbackTransaction(async () => {
      const fixture = await seedSessionPrLinkFixture("batched-write-spare", {
        1: "branch-1",
        2: "branch-2",
      });
      attachPrHeadAssociations(fixture, { 1: "branch-1", 2: "branch-2" });
      await seedRetryRows(fixture, ["branch-1", "branch-2"]);

      await persistSessionPrLinks(
        fixture,
        [prRef(1)],
        SessionPrLinkWriteMode.Merge
      );

      expect(await retryBranchNames(fixture)).toEqual(["feat/two"]);
    });
  });
});

function attachPrHeadAssociations(
  fixture: SessionPrLinkFixture,
  branchByPrNumber: Record<number, SessionPrLinkBranch>
): void {
  for (const [prNumber, branch] of Object.entries(branchByPrNumber)) {
    const key = [...fixture.detailMap.keys()].find((candidate) =>
      candidate.endsWith(`#${prNumber}`)
    );
    const resolution = key ? fixture.detailMap.get(key) : undefined;
    if (!(key && resolution)) {
      throw new Error(`fixture has no detail for PR ${prNumber}`);
    }
    fixture.detailMap.set(key, {
      ...resolution,
      branchAssociation: prHeadAggregate(Number(prNumber), branch),
    });
  }
}

function prHeadAggregate(
  prNumber: number,
  branch: SessionPrLinkBranch
): BranchRefAggregate {
  return {
    repositoryFullName: SESSION_PR_LINK_REPO,
    branchName: BRANCH_NAMES[branch],
    method: "pr_head_ref",
    relation: ArtifactRefRelation.Created,
    branchLifecycleEvents: [
      {
        kind: BranchLifecycleBoundaryKind.PrRaised,
        observedAt: OBSERVED_AT,
        evidenceId: `desktop-artifact-link:pr-${prNumber}`,
      },
    ],
    directParticipation: BranchParticipationKind.Wrote,
    directParticipationMethod: ArtifactRefMethod.PrCreateOutput,
    directParticipationObservedAt: OBSERVED_AT,
    pullRequestObserved: true,
    branchRefObserved: false,
    prRefs: [
      {
        repositoryFullName: SESSION_PR_LINK_REPO,
        prNumber,
        relationTypes: [SessionPrRelationType.Created],
      },
    ],
  };
}

async function seedRetryRows(
  fixture: SessionPrLinkFixture,
  branches: SessionPrLinkBranch[]
): Promise<void> {
  await withDb.tx(async (tx) => {
    await enqueueBranchMaterializationRetriesTx(tx, {
      organizationId: fixture.organizationId,
      sourceArtifactId: fixture.sessionArtifactId,
      aggregates: branches.map((branch, index) =>
        prHeadAggregate(index + 1, branch)
      ),
    });
  });
}

async function retryBranchNames(
  fixture: SessionPrLinkFixture
): Promise<string[]> {
  const rows = await withDb(
    (db) =>
      db.$queryRaw<Array<{ branch_name: string }>>`
      SELECT branch_name
      FROM branch_materialization_retries
      WHERE organization_id = ${fixture.organizationId}::uuid
        AND source_artifact_id = ${fixture.sessionArtifactId}::uuid
      ORDER BY branch_name
    `
  );
  return rows.map((row) => row.branch_name);
}

function recordExecuteRaw<T extends { $executeRaw: unknown }>(
  db: T,
  recorded: unknown[][]
): T {
  return new Proxy(db, {
    get(target, property) {
      const value = Reflect.get(target, property, target);
      if (typeof value !== "function") {
        return value;
      }
      if (property === "$executeRaw") {
        return (...args: unknown[]) => {
          recorded.push(args);
          return value.apply(target, args);
        };
      }
      return value.bind(target);
    },
  });
}

function persistedRows(fixture: SessionPrLinkFixture, sourceId: string) {
  return withDb((db) =>
    db.artifactLink.findMany({
      where: { organizationId: fixture.organizationId, sourceId },
      orderBy: { targetId: "asc" },
      select: {
        targetId: true,
        linkType: true,
        metadata: true,
        branchParticipation: true,
        branchParticipationMethod: true,
        branchParticipationObservedAt: true,
      },
    })
  );
}
