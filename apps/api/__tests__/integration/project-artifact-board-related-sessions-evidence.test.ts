import { randomUUID } from "node:crypto";
import { ArtifactSubtype, ArtifactType } from "@repo/api/src/types/artifact";
import {
  AttributionRelationshipKind,
  OperationKind,
  OperationReceiptOutcome,
  OperationSource,
} from "@repo/api/src/types/attribution-evidence";
import { BranchParticipationKind } from "@repo/api/src/types/branch";
import { DocumentStatus, IssueStatus } from "@repo/api/src/types/document";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRelatedSessionLink } from "@/__tests__/support/agent-sessions/related-session.test-fixtures";
import { createDbProducesLink } from "@/__tests__/support/artifacts/artifact-hierarchy.test-db";
import {
  type BoardFixture,
  readBoardRoots,
  seedBoardRoot,
  withBoardFixture,
} from "@/__tests__/support/artifacts/project-artifact-board.test-db";
import { listRelatedSessionsForArtifacts } from "@/app/agent-sessions/service/related-sessions";
import {
  createCommittedTestOrganizationTracker,
  createTestSessionDetail,
} from "../utils/db-helpers";

const flag = vi.hoisted(() => ({ onClerkOrganizationIds: new Set<string>() }));
vi.mock(
  "@/lib/feature-flags/server-feature-flag-evaluation",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/lib/feature-flags/server-feature-flag-evaluation")
    >()),
    evaluateServerFeatureFlagForOrganization: vi.fn(
      (_flag: unknown, clerkOrganizationId: string) =>
        Promise.resolve(flag.onClerkOrganizationIds.has(clerkOrganizationId))
    ),
  })
);

const organizations = createCommittedTestOrganizationTracker();

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-12552 board related sessions filter reads the cell's evidence",
  () => {
    afterEach(async () => {
      flag.onClerkOrganizationIds.clear();
      await organizations.cleanup();
    });

    it("keeps the cards the Related Sessions cell counts, by evidence with the flag on and by links with it off", async () => {
      await withBoardFixture(organizations, async (on) => {
        await withBoardFixture(organizations, async (off) => {
          await turnFlagOn(on.organizationId);
          const onRoots = await seedRelatedSessionFixture(on);
          const offRoots = await seedRelatedSessionFixture(off);

          const onKept = await filteredRoots(on, onRoots.session);
          expect(onKept).toEqual(
            [onRoots.evidenced, onRoots.branchLane].sort()
          );
          expect(onKept).toEqual(
            await rootsTheCellCounts(on, onRoots, onRoots.session)
          );

          const offKept = await filteredRoots(off, offRoots.session);
          expect(offKept).toEqual(
            [offRoots.linked, offRoots.branchLane].sort()
          );
          expect(offKept).toEqual(
            await rootsTheCellCounts(off, offRoots, offRoots.session)
          );
        });
      });
    });

    it("ISS-13822 AC-4 counts a descendant the selected session names, by evidence with the flag on and by links with it off", async () => {
      await withBoardFixture(organizations, async (on) => {
        await withBoardFixture(organizations, async (off) => {
          await turnFlagOn(on.organizationId);
          const onRoots = await seedRelatedSessionFixture(on);
          const offRoots = await seedRelatedSessionFixture(off);
          const onParent = await seedNamedChildTree(on, onRoots.session, {
            evidence: true,
            parentStatus: DocumentStatus.Draft,
            parentSubtype: ArtifactSubtype.Prd,
          });
          const offParent = await seedNamedChildTree(off, offRoots.session, {
            evidence: false,
            parentStatus: IssueStatus.Todo,
          });

          const onCounts = await laneCounts(
            on,
            onRoots.session,
            DocumentStatus.Draft
          );
          expect(onCounts.length).toBeGreaterThan(0);
          expect(new Set(onCounts.map((c) => JSON.stringify(c)))).toEqual(
            new Set([JSON.stringify([1, 3])])
          );
          const offCounts = await laneCounts(
            off,
            offRoots.session,
            IssueStatus.Todo
          );
          expect(offCounts.length).toBeGreaterThan(0);
          expect(new Set(offCounts.map((c) => JSON.stringify(c)))).toEqual(
            new Set([JSON.stringify([1, 3])])
          );
          expect(await filteredRoots(on, onRoots.session)).not.toContain(
            onParent
          );
          expect(await filteredRoots(off, offRoots.session)).not.toContain(
            offParent
          );
        });
      });
    });
  }
);

type RelatedSessionFixture = {
  session: string;
  evidenced: string;
  linked: string;
  branchLane: string;
  unrelated: string;
};

async function seedRelatedSessionFixture(
  fixture: BoardFixture
): Promise<RelatedSessionFixture> {
  const session = await createTestSessionDetail({
    label: "related",
    organizationId: fixture.organizationId,
    userId: fixture.userId,
  });
  const roots = {
    evidenced: await seedBoardRoot(fixture, {
      name: "Evidenced",
      sortOrder: 0,
      status: DocumentStatus.Draft,
      subtype: ArtifactSubtype.Prd,
    }),
    linked: await seedBoardRoot(fixture, {
      name: "Linked",
      sortOrder: 1,
      status: IssueStatus.Todo,
    }),
    branchLane: await seedBoardRoot(fixture, {
      name: "Branch lane",
      sortOrder: 2,
      status: "open",
      type: ArtifactType.Branch,
    }),
    unrelated: await seedBoardRoot(fixture, {
      name: "Unrelated",
      sortOrder: 3,
      status: IssueStatus.Todo,
    }),
  };
  await writeRevisionEvidence(fixture.organizationId, session, roots.evidenced);
  await createRelatedSessionLink({
    contributedAt: "2026-10-01T00:00:00.000Z",
    organizationId: fixture.organizationId,
    sourceId: session,
    targetId: roots.linked,
  });
  await createRelatedSessionLink({
    branchParticipation: BranchParticipationKind.Wrote,
    contributedAt: "2026-10-01T00:00:00.000Z",
    organizationId: fixture.organizationId,
    sourceId: session,
    targetId: roots.branchLane,
  });
  return { session, ...roots };
}

async function filteredRoots(
  fixture: BoardFixture,
  session: string
): Promise<string[]> {
  const { rootIds } = await readBoardRoots(fixture, {
    relatedSessionIds: [session],
  });
  return [...rootIds].sort();
}

async function rootsTheCellCounts(
  fixture: BoardFixture,
  roots: RelatedSessionFixture,
  session: string
): Promise<string[]> {
  const candidates = [
    roots.evidenced,
    roots.linked,
    roots.branchLane,
    roots.unrelated,
  ];
  const cells = await listRelatedSessionsForArtifacts(
    fixture.organizationId,
    candidates,
    undefined,
    { sessionArtifactIds: [session] }
  );
  return candidates
    .filter((artifactId) => (cells[artifactId]?.total ?? 0) > 0)
    .sort();
}

async function turnFlagOn(organizationId: string): Promise<void> {
  const organization = await withDb((db) =>
    db.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { clerkId: true },
    })
  );
  flag.onClerkOrganizationIds.add(organization.clerkId);
}

async function writeRevisionEvidence(
  organizationId: string,
  agentSessionId: string,
  targetArtifactId: string
): Promise<void> {
  await withDb((db) =>
    db.agentSessionOperationEvidence.create({
      data: {
        organizationId,
        agentSessionId,
        claimKey: `claude:toolu_${targetArtifactId}`,
        receiptId: randomUUID(),
        targetArtifactId,
        relationshipKind: AttributionRelationshipKind.Revision,
        outcome: OperationReceiptOutcome.Committed,
        operationKind: OperationKind.UpdateFields,
        source: OperationSource.Mcp,
        invokedAt: new Date("2026-10-02T00:00:00.000Z"),
        extractorVersion: 1,
        policyVersion: 1,
      },
      select: { id: true },
    })
  );
}

async function seedNamedChildTree(
  fixture: BoardFixture,
  session: string,
  input: {
    evidence: boolean;
    parentStatus: string;
    parentSubtype?: ArtifactSubtype;
  }
): Promise<string> {
  const parent = await seedBoardRoot(fixture, {
    name: "Unnamed parent",
    sortOrder: 10,
    status: input.parentStatus,
    ...(input.parentSubtype ? { subtype: input.parentSubtype } : {}),
  });
  const named = await seedBoardRoot(fixture, {
    name: "Named child",
    sortOrder: 11,
    status: IssueStatus.Todo,
  });
  const unnamed = await seedBoardRoot(fixture, {
    name: "Unnamed child",
    sortOrder: 12,
    status: IssueStatus.Todo,
  });
  await createDbProducesLink(fixture.organizationId, parent, named);
  await createDbProducesLink(fixture.organizationId, parent, unnamed);
  if (input.evidence) {
    await writeRevisionEvidence(fixture.organizationId, session, named);
  } else {
    await createRelatedSessionLink({
      contributedAt: "2026-10-01T00:00:00.000Z",
      organizationId: fixture.organizationId,
      sourceId: session,
      targetId: named,
    });
  }
  return parent;
}

async function laneCounts(
  fixture: BoardFixture,
  session: string,
  laneId: string
): Promise<[number | undefined, number | undefined][]> {
  const { pages } = await readBoardRoots(fixture, {
    relatedSessionIds: [session],
  });
  return pages.map((page) => {
    const lane = page.lanes.find((entry) => entry.id === laneId);
    return [lane?.count, lane?.representedCount];
  });
}
