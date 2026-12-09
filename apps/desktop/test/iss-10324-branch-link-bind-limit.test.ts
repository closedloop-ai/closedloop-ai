import assert from "node:assert/strict";
import { test } from "vitest";
import { getSharedBranchesServerPage } from "../src/main/branch/shared-branches-api.js";
import { createBranchCanonicalActivityReadMethods } from "../src/main/database/branch-activity-read.js";
import { createBranchMetricEventEvidenceMethods } from "../src/main/database/branch-metric-event-provenance.js";
import {
  readDistinctBranchKeyRows,
  readLocalBranchLinkRows,
} from "../src/main/database/branch-reads.js";
import { BRANCH_WRITE_METHOD_VALUES } from "../src/main/database/db-constants.js";
import {
  type AcDb,
  seeder,
  spyOnBoundParameters,
  withAcDb,
} from "./branch-reads-ac-test-helpers.js";

async function seedWideBranchCorpus(db: AcDb, count: number): Promise<void> {
  const seed = seeder(db);
  for (let index = 0; index < count; index++) {
    const sessionId = `session-wide-${index}`;
    await seed.session(sessionId);
    const artifactId = await seed.branch({
      branch: `feature/bind-limit-${index}`,
      firstPushedAt: "2026-06-01T00:00:00.000Z",
    });
    await seed.link({
      session: sessionId,
      artifactId,
      method: BRANCH_WRITE_METHOD_VALUES[0],
    });
  }
}

const WIDE_BRANCH_COUNT = 1200;

test("the list link read binds no host parameters at any corpus width", async () => {
  await withAcDb(async (db) => {
    await seedWideBranchCorpus(db, WIDE_BRANCH_COUNT);
    const spy = spyOnBoundParameters(db.prisma);

    const rows = await readLocalBranchLinkRows(spy.prisma);

    assert.equal(rows.length, WIDE_BRANCH_COUNT);
    assert.ok(
      spy.boundParameterCounts.length > 0,
      "the spy must have observed the read"
    );
    assert.deepEqual(
      spy.boundParameterCounts.filter((count) => count !== 0),
      []
    );
  });
});

test("the distinct-key read binds no host parameters at any corpus width", async () => {
  await withAcDb(async (db) => {
    await seedWideBranchCorpus(db, WIDE_BRANCH_COUNT);
    const spy = spyOnBoundParameters(db.prisma);

    const keys = await readDistinctBranchKeyRows(spy.prisma);

    assert.equal(keys.length, WIDE_BRANCH_COUNT);
    assert.ok(
      spy.boundParameterCounts.length > 0,
      "the spy must have observed the read"
    );
    assert.deepEqual(
      spy.boundParameterCounts.filter((count) => count !== 0),
      []
    );
  });
});

test("the Branches server page read survives a corpus past the bind limit", async () => {
  await withAcDb(async (db) => {
    await seedWideBranchCorpus(db, WIDE_BRANCH_COUNT);
    const source = {
      prisma: db.prisma,
      ...createBranchCanonicalActivityReadMethods(db.prisma),
      ...createBranchMetricEventEvidenceMethods(db.prisma),
    };

    const page = await getSharedBranchesServerPage(source, {});

    assert.ok(
      page.items.length > 0,
      "the wide corpus must still render branch rows"
    );
    assert.equal(page.total, WIDE_BRANCH_COUNT);
  });
});
