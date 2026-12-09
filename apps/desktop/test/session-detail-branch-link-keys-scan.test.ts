import assert from "node:assert/strict";
import { ArtifactRefTargetKind } from "@repo/api/src/types/session-artifact-link";
import { test } from "vitest";
import { readSessionBranchLinkKeys } from "../src/main/database/session-detail-link-reads.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const SESSION_ID = "session-many-branches";
const REPO = "acme/web";
// The read used to stop at 50 links (ISS-14597, CAP-034).
const BRANCH_COUNT = 60;
const BASE_MS = Date.parse("2026-11-01T00:00:00.000Z");

test("readSessionBranchLinkKeys returns every branch a session wrote, past the old 50-link scan", async () => {
  const { db, prisma, close } = await openTestPrisma();
  try {
    const now = new Date(BASE_MS).toISOString();
    await db.query(
      "INSERT INTO sessions (id, status, updated_at, last_activity_at, data_revision) VALUES ($1, 'inactive', $2, $2, 1)",
      [SESSION_ID, now]
    );
    for (let i = 0; i < BRANCH_COUNT; i++) {
      const branchName = `feature/b-${i}`;
      const observedAt = new Date(BASE_MS + i * 1000).toISOString();
      await db.query(
        `INSERT INTO artifacts (id, identity_key, kind, repo_full_name, branch_name, created_at, last_seen_at)
         VALUES ($1, $2, $3, $4, $5, $6, $6)`,
        [
          `art-${i}`,
          `branch:${REPO}:${branchName}`,
          ArtifactRefTargetKind.Branch,
          REPO,
          branchName,
          observedAt,
        ]
      );
      await db.query(
        `INSERT INTO session_artifact_links
           (id, session_id, artifact_id, relation, method, evidence, is_primary, status, extractor_version, observed_at, created_at)
         VALUES ($1, $2, $3, 'created', 'git_commit', '{}', 0, 'candidate', 7, $4, $4)`,
        [`link-${i}`, SESSION_ID, `art-${i}`, observedAt]
      );
    }

    const keys = await readSessionBranchLinkKeys(prisma, SESSION_ID);

    assert.equal(keys.length, BRANCH_COUNT);
    assert.equal(keys[0]?.branchName, `feature/b-${BRANCH_COUNT - 1}`);
    assert.equal(keys.at(-1)?.branchName, "feature/b-0");
  } finally {
    await close();
  }
});
