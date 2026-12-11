import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import {
  currentFileTotalsOracle,
  resolveDetailLocOracle,
} from "@/__tests__/support/stored-values/derived-branch-oracle/branch-loc";
import { drainUntilQuiescent } from "@/__tests__/support/stored-values/drain-until-quiescent";
import { PULL_REQUEST_AND_CHANGES_ENQUEUE_MIGRATION } from "@/__tests__/support/stored-values/pull-request-and-changes.test-fixtures";
import {
  type PullRequestAndChangesCase,
  seedPullRequestAndChangesCases,
} from "@/__tests__/support/stored-values/pull-request-and-changes-cases";
import {
  pullRequestAndChangesContract,
  seedPullRequestFiledUnderARenamedRepository,
} from "@/__tests__/support/stored-values/pull-request-and-changes-contract";
import {
  createSessionArtifact,
  runShippedEnqueue,
} from "@/__tests__/support/stored-values/session-link-facts.test-fixtures";
import {
  describeStoredValueContract,
  pendingMarkTargets,
  readStoredRows,
} from "@/__tests__/support/stored-values/stored-value-contract";
import { createPublicationBranch } from "@/__tests__/support/stored-values/verified-publication.test-fixtures";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { getBranchFileChangeTotals } from "@/app/branches/branch-read-service/file-change-totals-read";
import { pullRequestAndChangesStoredValue } from "@/app/branches/stored-values/pull-request-and-changes";
import { resolveStoredValueMarks } from "@/app/stored-values/drain-resolve";
import {
  StoredValueKey,
  StoredValueSubjectKind,
} from "@/app/stored-values/stored-value-types";

const DATABASE_URL = keys().DATABASE_URL;
const organizations = createCommittedTestOrganizationTracker();

type LocInputs = {
  id: string;
  headSha: string | null;
  fileCacheHeadSha: string | null;
  fileCacheCapped: boolean;
  additions: number | null;
  deletions: number | null;
  changedFiles: number | null;
  selected: boolean;
};

async function readTypeScriptLoc(
  organizationId: string,
  cases: readonly PullRequestAndChangesCase[]
): Promise<Map<string, (number | null)[]>> {
  const selection = JSON.stringify(
    Object.fromEntries(cases.map(({ branchId, row }) => [branchId, row[0]]))
  );
  const branches = await withDb((db) =>
    db.$queryRaw<LocInputs[]>(Prisma.sql`
      SELECT b.artifact_id::text AS id, b.head_sha AS "headSha",
             b.file_cache_head_sha AS "fileCacheHeadSha",
             b.file_cache_capped AS "fileCacheCapped",
             pr.additions, pr.deletions, pr.changed_files AS "changedFiles",
             pr.id IS NOT NULL AS selected
      FROM branch_detail b
      LEFT JOIN pull_request_detail pr
        ON pr.id::text = ${selection}::jsonb ->> b.artifact_id::text
      WHERE b.organization_id = ${organizationId}::uuid
    `)
  );
  const totals = await withDb((db) =>
    getBranchFileChangeTotals(
      db,
      organizationId,
      branches.map((branch) => branch.id)
    )
  );
  return new Map(
    branches.map((branch) => {
      const cache = currentFileTotalsOracle(
        totals.get(branch.id) ?? {
          headSha: null,
          fileCount: 0,
          additions: null,
          deletions: null,
        },
        branch.fileCacheHeadSha,
        branch.headSha,
        branch.fileCacheCapped
      );
      const loc = resolveDetailLocOracle(
        cache,
        branch.selected ? branch : null
      );
      return [
        branch.id,
        [
          loc.additions,
          loc.deletions,
          loc.filesChanged,
          cache.additions,
          cache.deletions,
        ],
      ];
    })
  );
}

describe.skipIf(!DATABASE_URL)(
  "ISS-13964 pull_request_and_changes stored value",
  () => {
    afterEach(() => organizations.cleanup());

    describeStoredValueContract(
      pullRequestAndChangesContract(organizations),
      () => organizations.cleanup()
    );

    it("settles every case of the parity fixture to its row today", async () => {
      const { organizationId, cases } =
        await seedPullRequestAndChangesCases(organizations);
      await drainUntilQuiescent();

      const stored = await readStoredRows(
        [organizationId],
        pullRequestAndChangesStoredValue
      );
      expect(
        cases.map(({ name, branchId }) => [name, stored.get(branchId)])
      ).toEqual(cases.map(({ name, row }) => [name, row]));
    });

    it("stores the lines changed the frozen currentFileTotals and resolveDetailLoc give", async () => {
      const { organizationId, cases } =
        await seedPullRequestAndChangesCases(organizations);
      await drainUntilQuiescent();

      const stored = await readStoredRows(
        [organizationId],
        pullRequestAndChangesStoredValue
      );
      const expected = await readTypeScriptLoc(organizationId, cases);
      expect(
        [...stored].map(([id, row]) => [id, row.slice(4, 9)]).sort()
      ).toEqual([...expected].sort());
      expect(
        new Set([...expected.values()].map((loc) => JSON.stringify(loc))).size
      ).toBeGreaterThanOrEqual(5);
    });

    it("a write to an artifact that is not a Branch appends no mark", async () => {
      const organizationId = await organizations.create();
      const owner = await createTestUser(organizationId);
      const sessionId = await createSessionArtifact({
        organizationId,
        ownerId: owner.id,
        targets: [],
      });
      await withDb((db) =>
        db.artifact.update({
          where: { id: sessionId },
          data: { status: SESSION_STATUS.ACTIVE },
        })
      );
      await withDb((db) => db.artifact.delete({ where: { id: sessionId } }));

      const [marks] = await withDb(
        (db) => db.$queryRaw<{ count: number }[]>`
          SELECT count(*)::int AS count FROM stored_value_marks
          WHERE value_key = ${StoredValueKey.PullRequestAndChanges}
            AND organization_id = ${organizationId}::uuid
        `
      );
      expect(marks?.count).toBe(0);
    });

    it("a pull_request_repository mark resolves the Branches owning a PR filed under the repository, and no other", async () => {
      const { world, filed } =
        await seedPullRequestFiledUnderARenamedRepository(organizations);
      await createPublicationBranch(world, { linked: true });
      await createPublicationBranch(world);
      await drainUntilQuiescent();

      await withDb(
        (db) => db.$executeRaw`
          INSERT INTO stored_value_marks (value_key, subject_kind, subject_key)
          VALUES (${StoredValueKey.PullRequestAndChanges}, ${StoredValueSubjectKind.PullRequestRepository}, ${world.repositoryId})
        `
      );

      expect(
        await pendingMarkTargets(pullRequestAndChangesStoredValue)
      ).toEqual([filed.id]);
      await drainUntilQuiescent();
    });

    it("backfill = recompute: the shipped enqueue settles every Branch to its row", async () => {
      const { organizationId, cases } =
        await seedPullRequestAndChangesCases(organizations);
      await drainUntilQuiescent();
      await withDb(
        (db) => db.$executeRaw`
          UPDATE branch_detail
             SET list_pull_request_detail_id = NULL,
                 associated_pull_request_count = associated_pull_request_count + 1,
                 list_pull_request_observed = NOT list_pull_request_observed,
                 list_status = NULL,
                 loc_additions = -1, loc_deletions = -1, loc_files_changed = -1,
                 loc_cache_additions = -1, loc_cache_deletions = -1,
                 file_change_raw_total = -1
           WHERE organization_id = ${organizationId}::uuid
        `
      );

      await runShippedEnqueue(PULL_REQUEST_AND_CHANGES_ENQUEUE_MIGRATION);
      const dueRows = await withDb(
        (db) => db.$queryRaw<{ due: number }[]>`
          SELECT count(*)::int AS due FROM stored_value_queue
           WHERE value_key = ${pullRequestAndChangesStoredValue.key}
             AND organization_id = ${organizationId}::uuid
             AND next_attempt_at <= now()
        `
      );
      expect(dueRows).toEqual([{ due: 0 }]);
      const [live] = cases;
      if (!live) {
        throw new Error("the parity fixture seeds at least one Branch");
      }
      await withDb(
        (db) => db.$executeRaw`
          INSERT INTO stored_value_marks (value_key, subject_kind, subject_key)
          VALUES (${StoredValueKey.PullRequestAndChanges}, ${StoredValueSubjectKind.Branch}, ${live.branchId})
        `
      );
      await resolveStoredValueMarks({
        valueKeys: [StoredValueKey.PullRequestAndChanges],
      });
      const dueAfterMark = await withDb(
        (db) => db.$queryRaw<{ targetKey: string }[]>`
          SELECT target_key AS "targetKey" FROM stored_value_queue
           WHERE value_key = ${pullRequestAndChangesStoredValue.key}
             AND organization_id = ${organizationId}::uuid
             AND next_attempt_at <= now()
        `
      );
      expect(dueAfterMark).toEqual([{ targetKey: live.branchId }]);
      await withDb(
        (db) => db.$executeRaw`
          UPDATE stored_value_queue SET next_attempt_at = now()
           WHERE value_key = ${pullRequestAndChangesStoredValue.key}
             AND organization_id = ${organizationId}::uuid
        `
      );
      await drainUntilQuiescent();

      const stored = await readStoredRows(
        [organizationId],
        pullRequestAndChangesStoredValue
      );
      expect(
        cases.map(({ name, branchId }) => [name, stored.get(branchId)])
      ).toEqual(cases.map(({ name, row }) => [name, row]));
    });
  }
);
