import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { MAX_DASHBOARD_PULL_REQUEST_PAGE_LIMIT } from "../src/main/database/db-constants.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import {
  artifactIdFromIdentityKey,
  computeIdentityKey,
} from "../src/main/enrichment/identity-key.js";

const NOW = "2026-06-22T00:00:00.000Z";
const T1 = "2026-06-20T10:00:00.000Z";
const REPO = "closedloop-ai/closedloop-ai";
const SESSION_ID = "s-many-prs";

type SeededDb = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

async function seedPullRequest(
  db: SeededDb,
  prNumber: number,
  observedAt: string | null
): Promise<void> {
  const identityKey = computeIdentityKey({
    kind: "pull_request",
    repoFullName: REPO,
    prNumber,
  });
  const artifactId = artifactIdFromIdentityKey(identityKey);
  await db.run(
    `INSERT INTO artifacts
       (id, identity_key, kind, repo_full_name, pr_number, title,
        harness, observed_at, created_at, last_seen_at)
     VALUES ($1, $2, 'pull_request', $3, $4, $5, 'claude', $6, $7, $7)`,
    artifactId,
    identityKey,
    REPO,
    prNumber,
    `PR ${prNumber}`,
    observedAt,
    T1
  );
  await db.run(
    `INSERT INTO session_artifact_links
       (id, session_id, artifact_id, relation, method, evidence, is_primary,
        status, extractor_version, observed_at, created_at)
     VALUES ($1, $2, $3, 'created', 'test_fixture', '{}', 0, 'candidate', 1, $4, $4)`,
    `${SESSION_ID}:${artifactId}:created`,
    SESSION_ID,
    artifactId,
    T1
  );
}

test("getPullRequests caps the page at MAX_DASHBOARD_PULL_REQUEST_PAGE_LIMIT and honors limit/offset", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "dashboard-pr-window-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  const db = await openSqliteAgentDatabase({
    dataDir,
    detectBillingMode: () => "metered_api",
    now: () => NOW,
  });
  try {
    await db.run(
      `INSERT INTO sessions (id, name, status, started_at, updated_at, harness)
       VALUES ($1, $1, 'inactive', $2, $2, 'claude')`,
      SESSION_ID,
      T1
    );

    const prCount = MAX_DASHBOARD_PULL_REQUEST_PAGE_LIMIT + 20;
    for (let i = 0; i < prCount; i++) {
      await seedPullRequest(
        db,
        i + 1,
        new Date(Date.parse(T1) + i * 60_000).toISOString()
      );
    }
    const expectedNumberAt = (rank: number) => prCount - rank;

    const defaulted = await db.dashboard.getPullRequests();
    assert.equal(defaulted.length, MAX_DASHBOARD_PULL_REQUEST_PAGE_LIMIT);
    assert.equal(defaulted[0]?.prNumber, expectedNumberAt(0));

    const greedy = await db.dashboard.getPullRequests({ limit: prCount * 10 });
    assert.equal(greedy.length, MAX_DASHBOARD_PULL_REQUEST_PAGE_LIMIT);

    const firstPage = await db.dashboard.getPullRequests({ limit: 5 });
    const secondPage = await db.dashboard.getPullRequests({
      limit: 5,
      offset: 5,
    });
    assert.deepEqual(
      firstPage.map((pr) => pr.prNumber),
      [0, 1, 2, 3, 4].map(expectedNumberAt)
    );
    assert.deepEqual(
      secondPage.map((pr) => pr.prNumber),
      [5, 6, 7, 8, 9].map(expectedNumberAt)
    );
    assert.equal(firstPage[0]?.title, `PR ${expectedNumberAt(0)}`);
    assert.equal(firstPage[0]?.repoFullName, REPO);

    const floored = await db.dashboard.getPullRequests({
      limit: -1,
      offset: -5,
    });
    assert.deepEqual(
      floored.map((pr) => pr.prNumber),
      [expectedNumberAt(0)]
    );

    const fractional = await db.dashboard.getPullRequests({
      limit: 3.7,
      offset: 1.9,
    });
    assert.deepEqual(
      fractional.map((pr) => pr.prNumber),
      [1, 2, 3].map(expectedNumberAt)
    );

    const notANumber = await db.dashboard.getPullRequests({
      limit: Number.NaN,
      offset: Number.POSITIVE_INFINITY,
    });
    assert.equal(notANumber.length, MAX_DASHBOARD_PULL_REQUEST_PAGE_LIMIT);
    assert.equal(notANumber[0]?.prNumber, expectedNumberAt(0));

    const beyond = await db.dashboard.getPullRequests({ offset: prCount });
    assert.deepEqual(beyond, []);

    const absurd = await db.dashboard.getPullRequests({
      offset: Number.MAX_VALUE,
    });
    assert.deepEqual(absurd, []);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("getPullRequests orders by observed_at DESC in SQL, keeping an unstamped PR at the tail", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "dashboard-pr-order-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  const db = await openSqliteAgentDatabase({
    dataDir,
    detectBillingMode: () => "metered_api",
    now: () => NOW,
  });
  try {
    await db.run(
      `INSERT INTO sessions (id, name, status, started_at, updated_at, harness)
       VALUES ($1, $1, 'inactive', $2, $2, 'claude')`,
      SESSION_ID,
      T1
    );
    await seedPullRequest(db, 11, "2026-06-20T10:02:00.000Z");
    await seedPullRequest(db, 12, null);
    await seedPullRequest(db, 13, "2026-06-20T10:09:00.000Z");
    await seedPullRequest(db, 14, "2026-06-20T10:05:00.000Z");

    const prs = await db.dashboard.getPullRequests();
    assert.deepEqual(
      prs.map((pr) => pr.prNumber),
      [13, 14, 11, 12]
    );

    const firstPage = await db.dashboard.getPullRequests({ limit: 3 });
    assert.deepEqual(
      firstPage.map((pr) => pr.prNumber),
      [13, 14, 11]
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("getPullRequests orders by INSTANT, so a legacy non-canonical observed_at cannot jump the page", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "dashboard-pr-legacy-ts-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  const db = await openSqliteAgentDatabase({
    dataDir,
    detectBillingMode: () => "metered_api",
    now: () => NOW,
  });
  try {
    await db.run(
      `INSERT INTO sessions (id, name, status, started_at, updated_at, harness)
       VALUES ($1, $1, 'inactive', $2, $2, 'claude')`,
      SESSION_ID,
      T1
    );
    await seedPullRequest(db, 21, "2026-06-20T09:00:00.000Z");
    await seedPullRequest(db, 22, "2026-06-20T10:00:00+02:00");
    await seedPullRequest(db, 23, "unknown");

    assert.deepEqual(
      (await db.dashboard.getPullRequests()).map((pr) => pr.prNumber),
      [21, 22, 23]
    );

    assert.deepEqual(
      (await db.dashboard.getPullRequests({ limit: 1 })).map(
        (pr) => pr.prNumber
      ),
      [21]
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("getPullRequests keeps one row per artifact when a session has two pull_requests rows for the same PR", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "dashboard-pr-fanout-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  const db = await openSqliteAgentDatabase({
    dataDir,
    detectBillingMode: () => "metered_api",
    now: () => NOW,
  });
  try {
    await db.run(
      `INSERT INTO sessions (id, name, status, started_at, updated_at, harness)
       VALUES ($1, $1, 'inactive', $2, $2, 'claude')`,
      SESSION_ID,
      T1
    );
    await seedPullRequest(db, 31, "2026-06-20T10:00:00.000Z");
    await seedPullRequest(db, 32, "2026-06-20T09:00:00.000Z");

    for (const [id, url, branch, observedAt] of [
      [
        "pr-row-canonical",
        "https://github.com/closedloop-ai/closedloop-ai/pull/31",
        "head-canonical",
        "2026-06-20T10:00:00.000Z",
      ],
      [
        "pr-row-files-suffix",
        "https://github.com/closedloop-ai/closedloop-ai/pull/31/files",
        "head-files-suffix",
        "2026-06-20T09:30:00.000Z",
      ],
    ]) {
      await db.run(
        `INSERT INTO pull_requests
           (id, session_id, pr_url, pr_number, repo_full_name, branch_name,
            harness, observed_at, created_at)
         VALUES ($1, $2, $3, 31, $4, $5, 'claude', $6, $6)`,
        id,
        SESSION_ID,
        url,
        REPO,
        branch,
        observedAt
      );
    }

    const prs = await db.dashboard.getPullRequests();
    assert.deepEqual(
      prs.map((pr) => pr.prNumber),
      [31, 32]
    );
    assert.equal(prs[0]?.branchName, "head-canonical");

    assert.deepEqual(
      (await db.dashboard.getPullRequests({ limit: 1, offset: 1 })).map(
        (pr) => pr.prNumber
      ),
      [32]
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
