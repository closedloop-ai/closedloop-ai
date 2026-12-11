import { ArtifactType } from "@repo/api/src/types/artifact";
import { BranchStatus } from "@repo/api/src/types/branch";
import { BranchActivitySource } from "@repo/api/src/types/branch-activity";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import { drainUntilQuiescent } from "@/__tests__/support/stored-values/drain-until-quiescent";
import {
  ATOM_AT,
  createLinkedSession,
  insertAtomRow,
  LAST_ACTIVITY_ENQUEUE_MIGRATION,
  LATER_SESSION_AT,
  OLDER_ATOM_AT,
  persistAtom,
  seedActivityWorld,
} from "@/__tests__/support/stored-values/last-activity.test-fixtures";
import { seedLastActivityCases } from "@/__tests__/support/stored-values/last-activity-cases";
import { lastActivityContract } from "@/__tests__/support/stored-values/last-activity-contract";
import {
  createSessionArtifact,
  runShippedEnqueue,
} from "@/__tests__/support/stored-values/session-link-facts.test-fixtures";
import {
  describeStoredValueContract,
  readStoredRows,
} from "@/__tests__/support/stored-values/stored-value-contract";
import { createPublicationBranch } from "@/__tests__/support/stored-values/verified-publication.test-fixtures";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { resolveDetailSessionTabs } from "@/app/agent-components/service/detail-session-tabs";
import { lastActivityStoredValue } from "@/app/branches/stored-values/last-activity";
import {
  StoredValueKey,
  StoredValueSubjectKind,
} from "@/app/stored-values/stored-value-types";

const DATABASE_URL = keys().DATABASE_URL;
const organizations = createCommittedTestOrganizationTracker();
const POISONED_AT = new Date("2031-01-01T00:00:00.000Z");

async function readStoredInstants(
  organizationId: string
): Promise<Map<string, unknown>> {
  const rows = await readStoredRows([organizationId], lastActivityStoredValue);
  return new Map([...rows].map(([id, [instant]]) => [id, instant]));
}

async function countMarks(organizationId: string): Promise<number> {
  const [marks] = await withDb(
    (db) => db.$queryRaw<{ count: number }[]>`
      SELECT count(*)::int AS count FROM stored_value_marks
      WHERE value_key = ${StoredValueKey.LastActivity}
        AND organization_id = ${organizationId}::uuid
    `
  );
  return marks?.count ?? 0;
}

async function markedBranches(organizationId: string): Promise<string[]> {
  const rows = await withDb(
    (db) => db.$queryRaw<{ branchId: string }[]>`
      SELECT DISTINCT subject_key AS "branchId" FROM stored_value_marks
      WHERE value_key = ${StoredValueKey.LastActivity}
        AND organization_id = ${organizationId}::uuid
        AND subject_kind = ${StoredValueSubjectKind.Branch}
    `
  );
  return rows.map((row) => row.branchId).sort();
}

describe.skipIf(!DATABASE_URL)("ISS-13964 last_activity stored value", () => {
  afterEach(() => organizations.cleanup());

  describeStoredValueContract(lastActivityContract(organizations), () =>
    organizations.cleanup()
  );

  it("settles every case of the parity fixture to its instant today", async () => {
    const { organizationId, cases } =
      await seedLastActivityCases(organizations);
    await drainUntilQuiescent();

    const stored = await readStoredInstants(organizationId);
    expect(
      cases.map(({ name, branchId }) => [name, stored.get(branchId)])
    ).toEqual(cases.map(({ name, lastActivityAt }) => [name, lastActivityAt]));
  });

  it("a write to an artifact that is not a session appends no mark, and a session's does", async () => {
    const organizationId = await organizations.create();
    const owner = await createTestUser(organizationId);
    await drainUntilQuiescent();
    const artifact = await withDb((db) =>
      db.artifact.create({
        data: {
          organizationId,
          type: ArtifactType.Branch,
          name: "iss13964-not-a-session",
          status: BranchStatus.Open,
        },
        select: { id: true },
      })
    );
    await withDb((db) =>
      db.artifact.update({
        where: { id: artifact.id },
        data: { status: BranchStatus.Closed },
      })
    );
    await withDb((db) => db.artifact.delete({ where: { id: artifact.id } }));
    expect(await countMarks(organizationId)).toBe(0);

    await createSessionArtifact({
      organizationId,
      ownerId: owner.id,
      targets: [],
    });
    expect(await countMarks(organizationId)).toBe(1);
  });

  it("an atom marks its Branch only while its source is canonical, on both sides of an update", async () => {
    const world = await seedActivityWorld(organizations);
    const branch = await createPublicationBranch(world);
    const other = await createPublicationBranch(world);
    const { organizationId } = world;
    const marksOf = async (write: () => Promise<unknown>) => {
      await drainUntilQuiescent();
      await write();
      return await markedBranches(organizationId);
    };
    const updateAtoms = (
      from: { branchId: string; source: BranchActivitySource },
      to: { branchId: string; source: BranchActivitySource }
    ) =>
      withDb(
        (db) => db.$executeRaw`
          UPDATE branch_activity_atoms
          SET branch_artifact_id = ${to.branchId}::uuid, source = ${to.source}
          WHERE organization_id = ${organizationId}::uuid
            AND branch_artifact_id = ${from.branchId}::uuid
            AND source = ${from.source}
        `
      );
    const pushLoc = (branchId: string) => ({
      branchId,
      source: BranchActivitySource.PushLoc,
    });
    const review = (branchId: string) => ({
      branchId,
      source: BranchActivitySource.PullRequestReview,
    });

    expect(
      await marksOf(() =>
        insertAtomRow(world, branch.id, ATOM_AT, {
          source: BranchActivitySource.PushLoc,
        })
      )
    ).toEqual([]);
    expect(
      await marksOf(() => persistAtom(world, branch.id, OLDER_ATOM_AT))
    ).toEqual([branch.id]);
    expect(
      await marksOf(() => updateAtoms(pushLoc(branch.id), pushLoc(other.id)))
    ).toEqual([]);
    expect(
      await marksOf(() => updateAtoms(pushLoc(other.id), review(other.id)))
    ).toEqual([other.id]);
    expect(
      await marksOf(() => updateAtoms(review(other.id), review(branch.id)))
    ).toEqual([branch.id, other.id].sort());
    expect(
      await marksOf(() => updateAtoms(review(branch.id), pushLoc(branch.id)))
    ).toEqual([branch.id]);
  });

  it("backfill = recompute: the shipped enqueue settles every Branch to its instant", async () => {
    const { organizationId, cases } =
      await seedLastActivityCases(organizations);
    await drainUntilQuiescent();
    await withDb(
      (db) => db.$executeRaw`
        UPDATE branch_detail SET last_activity_at = ${POISONED_AT}
        WHERE organization_id = ${organizationId}::uuid
      `
    );

    await runShippedEnqueue(LAST_ACTIVITY_ENQUEUE_MIGRATION);
    await drainUntilQuiescent();

    const stored = await readStoredInstants(organizationId);
    expect(
      cases.map(({ name, branchId }) => [name, stored.get(branchId)])
    ).toEqual(cases.map(({ name, lastActivityAt }) => [name, lastActivityAt]));
  });

  it("the Agent Component Branches tab reads the settled list instant", async () => {
    const world = await seedActivityWorld(organizations);
    const withAtom = await createPublicationBranch(world);
    const sessionOnly = await createPublicationBranch(world);
    const sessionId = await createLinkedSession(
      world,
      [withAtom.id, sessionOnly.id],
      LATER_SESSION_AT
    );
    await persistAtom(world, withAtom.id, ATOM_AT);
    await drainUntilQuiescent();

    const { branchesTab } = await withDb((db) =>
      resolveDetailSessionTabs(
        db,
        world.organizationId,
        new Map([[sessionId, 1]])
      )
    );

    expect(
      branchesTab.map((row) => [row.branchName, row.lastActivityAt]).sort()
    ).toEqual(
      [
        [withAtom.branchName, ATOM_AT.toISOString()],
        [sessionOnly.branchName, LATER_SESSION_AT.toISOString()],
      ].sort()
    );
  });
});
