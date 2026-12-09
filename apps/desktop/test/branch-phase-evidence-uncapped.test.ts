import assert from "node:assert/strict";
import { describe, test } from "vitest";
import {
  readBranchAnalyticsActivitySegmentRows,
  readBranchAnalyticsLifecycleEventRows,
} from "../src/main/database/branch-analytics-phase-evidence.js";
import { createBranchMetricEventEvidenceMethods } from "../src/main/database/branch-metric-event-provenance.js";
import {
  AC_T0,
  AC_T1,
  type AcDb,
  seeder,
  withAcDb,
} from "./branch-reads-ac-test-helpers.js";

const OVER_OLD_SEGMENT_CEILING = 50_001;
const OVER_OLD_LIFECYCLE_CEILING = 10_001;

describe("Branch phase evidence is read whole", () => {
  test("returns every segment past the old 50,000 ceiling", async () => {
    await withAcDb(async (db) => {
      const seed = seeder(db);
      await seed.session("s1");
      const artifactId = await seed.branch({
        branch: "b1",
        repo: "acme/one",
      });
      await seed.link({ session: "s1", artifactId, method: "git_push" });
      await insertSegments(db, "s1", OVER_OLD_SEGMENT_CEILING);

      const rows = await readBranchAnalyticsActivitySegmentRows(db.prisma, [
        { repoFullName: "acme/one", branchName: "b1" },
      ]);

      assert.equal(rows.length, OVER_OLD_SEGMENT_CEILING);
      assert.deepEqual(
        rows.map((row) => row.startMs).slice(0, 3),
        [0, 1000, 2000]
      );
      assert.equal(rows.at(-1)?.startMs, (OVER_OLD_SEGMENT_CEILING - 1) * 1000);
    });
  });

  test("returns every lifecycle event past the old 10,000 ceiling", async () => {
    await withAcDb(async (db) => {
      const seed = seeder(db);
      const artifactId = await seed.branch({
        branch: "b1",
        repo: "acme/one",
      });
      await insertLinkedSessions(db, artifactId, OVER_OLD_LIFECYCLE_CEILING);

      const rows = await readBranchAnalyticsLifecycleEventRows(db.prisma, [
        { repoFullName: "acme/one", branchName: "b1" },
      ]);

      assert.equal(rows.length, OVER_OLD_LIFECYCLE_CEILING);
    });
  });

  test("the renderer-wired provenance read admits every segment past the old ceiling", async () => {
    await withAcDb(async (db) => {
      const seed = seeder(db);
      await seed.session("s1");
      const artifactId = await seed.branch({
        branch: "b1",
        repo: "acme/one",
      });
      await seed.link({ session: "s1", artifactId, method: "git_push" });
      await insertSegments(db, "s1", OVER_OLD_SEGMENT_CEILING);

      const evidence = await createBranchMetricEventEvidenceMethods(
        db.prisma
      ).readBranchMetricEventEvidence({
        bounds: { startIso: AC_T0, endIso: AC_T1 },
        branchKeys: [{ repoFullName: "acme/one", branchName: "b1" }],
      });

      assert.equal(evidence.activitySegments.length, OVER_OLD_SEGMENT_CEILING);
      assert.deepEqual(
        evidence.activitySegments.map((segment) => segment.startMs),
        Array.from(
          { length: OVER_OLD_SEGMENT_CEILING },
          (_, index) => index * 1000
        )
      );
    });
  });
});

async function insertSegments(
  db: AcDb,
  sessionId: string,
  count: number
): Promise<void> {
  const rowsPerStatement = 500;
  for (let start = 0; start < count; start += rowsPerStatement) {
    const batch = Math.min(rowsPerStatement, count - start);
    const values: string[] = [];
    for (let offset = 0; offset < batch; offset += 1) {
      const index = start + offset;
      values.push(
        `('seg-${sessionId}-${index}', '${sessionId}', 'build', ${
          index * 1000
        }, ${index * 1000 + 500}, 1, '[]', 1, '${AC_T0}')`
      );
    }
    await db.run(
      `INSERT INTO session_activity_segments
         (id, session_id, phase, start_ms, end_ms, confidence,
          evidence_layers, version, observed_at)
       VALUES ${values.join(", ")}`
    );
  }
}

async function insertLinkedSessions(
  db: AcDb,
  artifactId: string,
  count: number
): Promise<void> {
  const rowsPerStatement = 500;
  for (let start = 0; start < count; start += rowsPerStatement) {
    const batch = Math.min(rowsPerStatement, count - start);
    const sessions: string[] = [];
    const links: string[] = [];
    for (let offset = 0; offset < batch; offset += 1) {
      const id = `lc-${start + offset}`;
      sessions.push(
        `('${id}', 'completed', '${AC_T0}', '${AC_T0}', 'metered_api')`
      );
      links.push(
        `('lnk-${id}', '${id}', '${artifactId}', 'created', 'git_push', 'e', 0, 7, '${AC_T0}', '${AC_T0}')`
      );
    }
    await db.run(
      `INSERT INTO sessions (id, status, started_at, ended_at, billing_mode)
       VALUES ${sessions.join(", ")}`
    );
    await db.run(
      `INSERT INTO session_artifact_links
         (id, session_id, artifact_id, relation, method, evidence,
          is_primary, extractor_version, observed_at, created_at)
       VALUES ${links.join(", ")}`
    );
  }
}
