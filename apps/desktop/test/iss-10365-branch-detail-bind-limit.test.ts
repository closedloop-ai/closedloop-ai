import assert from "node:assert/strict";
import { encodeBranchId } from "@repo/api/src/types/branch";
import { test } from "vitest";
import { getSharedBranchDetail } from "../src/main/branch/shared-branches-api.js";
import { createBranchCanonicalActivityReadMethods } from "../src/main/database/branch-activity-read.js";
import { createBranchMetricEventEvidenceMethods } from "../src/main/database/branch-metric-event-provenance.js";
import {
  readBranchCommitRowsForSessions,
  readSessionBranchCounts,
} from "../src/main/database/branch-reads.js";
import {
  BRANCH_WRITE_METHOD_VALUES,
  EVENT_INSERT_PARAM_CAP,
} from "../src/main/database/db-constants.js";
import {
  AC_T0,
  type AcDb,
  insertCommitArtifact,
  seeder,
  spyOnBoundParameters,
  withAcDb,
} from "./branch-reads-ac-test-helpers.js";

const WIDE_SESSION_COUNT = 1200;
const BRANCH = { repoFullName: "acme/web", branchName: "main" };

async function seedWideSessionBranch(db: AcDb, count: number): Promise<void> {
  const seed = seeder(db);
  const artifactId = await seed.branch({
    branch: BRANCH.branchName,
    firstPushedAt: AC_T0,
  });
  for (let index = 0; index < count; index++) {
    const sessionId = `session-wide-${index}`;
    await seed.session(sessionId);
    await seed.link({
      session: sessionId,
      artifactId,
      method: BRANCH_WRITE_METHOD_VALUES[0],
    });
    await insertCommitArtifact(db, {
      id: `commit-wide-${index}`,
      session: sessionId,
      branch: BRANCH.branchName,
      committedAt: `2026-06-01T00:00:${String(index % 60).padStart(2, "0")}.000Z`,
      sha: `sha-wide-${index}`,
    });
  }
}

const sessionIdsFor = (count: number): string[] =>
  Array.from({ length: count }, (_, index) => `session-wide-${index}`);

test("the detail commit read binds a constant parameter count at any session width", async () => {
  await withAcDb(async (db) => {
    await seedWideSessionBranch(db, WIDE_SESSION_COUNT);
    const spy = spyOnBoundParameters(db.prisma);

    const rows = await readBranchCommitRowsForSessions(
      spy.prisma,
      sessionIdsFor(WIDE_SESSION_COUNT),
      BRANCH
    );

    assert.equal(rows.length, WIDE_SESSION_COUNT);
    assert.ok(
      spy.boundParameterCounts.length > 0,
      "the spy must have observed the read"
    );
    assert.deepEqual(
      spy.boundParameterCounts.filter((count) => count !== 1),
      []
    );
    assert.ok(
      spy.boundParameterCounts.every((count) => count <= EVENT_INSERT_PARAM_CAP)
    );
  });
});

test("the detail even-split divisor read binds a constant parameter count at any session width", async () => {
  await withAcDb(async (db) => {
    await seedWideSessionBranch(db, WIDE_SESSION_COUNT);
    const spy = spyOnBoundParameters(db.prisma);

    const counts = await readSessionBranchCounts(
      spy.prisma,
      sessionIdsFor(WIDE_SESSION_COUNT),
      [BRANCH]
    );

    assert.equal(counts.size, WIDE_SESSION_COUNT);
    assert.equal(counts.get("session-wide-0"), 1);
    assert.ok(
      spy.boundParameterCounts.length > 0,
      "the spy must have observed the read"
    );
    assert.deepEqual(
      spy.boundParameterCounts.filter((count) => count !== 2),
      []
    );
    assert.ok(
      spy.boundParameterCounts.every((count) => count <= EVENT_INSERT_PARAM_CAP)
    );
  });
});

test("the branch detail opens for a branch written by more sessions than the cap", async () => {
  await withAcDb(async (db) => {
    await seedWideSessionBranch(db, WIDE_SESSION_COUNT);
    const source = {
      prisma: db.prisma,
      ...createBranchCanonicalActivityReadMethods(db.prisma),
      ...createBranchMetricEventEvidenceMethods(db.prisma),
    };

    const detail = await getSharedBranchDetail(source, encodeBranchId(BRANCH));

    assert.ok(detail, "the wide-session branch must still resolve a detail");
    assert.equal(detail.branchName, BRANCH.branchName);
    assert.equal(detail.commits.length, WIDE_SESSION_COUNT);
  });
});
