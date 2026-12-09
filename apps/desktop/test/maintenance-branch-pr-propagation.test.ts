import assert from "node:assert/strict";
import { test } from "vitest";
import {
  linkBranchSessionsToPr,
  propagateBranchPrLinks,
  removeUnauthoredBranchPrLinks,
} from "../src/main/database/branch-pr-attribution.js";
import { propagateAllBranchPrLinks } from "../src/main/database/pr-link-maintenance.js";
import {
  assertNarrowedTo,
  recordDesktopWrites,
} from "./discarded-write-narrowing-utils.js";
import { type OpenTestPrisma, openTestPrisma } from "./prisma-test-utils.js";

const NOW = "2026-06-22T12:00:00.000Z";
type Store = OpenTestPrisma["db"];
const noopLog = () => {};

async function seedSession(
  store: Store,
  id: string,
  status: string,
  updatedAt: string
): Promise<void> {
  await store.query(
    "INSERT INTO sessions (id, status, updated_at, last_activity_at, data_revision) VALUES ($1, $2, $3, $3, $4)",
    [id, status, updatedAt, 1]
  );
}

const REPO = "closedloop-ai/closedloop-ai";
const BRANCH = "fix/desktop-sessions-loading-stall";
const PR_NUMBER = 3837;
const BRANCH_ARTIFACT_ID = "art-branch-1";
const PR_ARTIFACT_ID = "art-pr-1";
const PR_IDENTITY_KEY = `pull_request:${REPO}#${PR_NUMBER}`;

async function seedBranchPrFixture(
  store: Store,
  sessionId: string,
  linkRelation: string,
  linkMethod: string,
  extractorVersion = 7,
  branchName = BRANCH
): Promise<void> {
  await seedSession(store, sessionId, "active", NOW);
  await store.query(
    `INSERT INTO artifacts
       (id, identity_key, kind, repo_full_name, branch_name, created_at, last_seen_at)
     VALUES ($1, $2, 'branch', $3, $4, $5, $5)`,
    [BRANCH_ARTIFACT_ID, `branch:${REPO}#${branchName}`, REPO, branchName, NOW]
  );
  await store.query(
    `INSERT INTO session_artifact_links
       (id, session_id, artifact_id, relation, method, evidence, is_primary,
        status, extractor_version, observed_at, created_at)
     VALUES ($1, $2, $3, $4, $5, '{}', 0, 'candidate', $6, $7, $7)`,
    [
      `link-branch-${sessionId}`,
      sessionId,
      BRANCH_ARTIFACT_ID,
      linkRelation,
      linkMethod,
      extractorVersion,
      NOW,
    ]
  );
  await store.query(
    `INSERT INTO pull_requests (id, pr_url, pr_number, repo_full_name, branch_name)
     VALUES ($1, $2, $3, $4, $5)`,
    [
      "pr-row-1",
      `https://github.com/${REPO}/pull/${PR_NUMBER}`,
      PR_NUMBER,
      REPO,
      branchName,
    ]
  );
  await store.query(
    `INSERT INTO artifacts
       (id, identity_key, kind, repo_full_name, pr_number, branch_name,
        created_at, last_seen_at)
     VALUES ($1, $2, 'pull_request', $3, $4, $5, $6, $6)`,
    [PR_ARTIFACT_ID, PR_IDENTITY_KEY, REPO, PR_NUMBER, branchName, NOW]
  );
}

async function countSessionPrLinks(
  store: Store,
  sessionId: string
): Promise<number> {
  const result = await store.query<{ n: number }>(
    "SELECT COUNT(*) AS n FROM session_artifact_links WHERE session_id = $1 AND artifact_id = $2",
    [sessionId, PR_ARTIFACT_ID]
  );
  return Number(result.rows[0]?.n ?? 0);
}

test("propagateAllBranchPrLinks does NOT link a workspace/start_branch branch-link to a PR (FEA-4377)", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedBranchPrFixture(
      store,
      "workspace-only",
      "workspace",
      "start_branch"
    );

    const linked = await propagateAllBranchPrLinks(prisma, noopLog);

    assert.equal(linked, 0);
    assert.equal(await countSessionPrLinks(store, "workspace-only"), 0);
  } finally {
    await close();
  }
});

test("propagateAllBranchPrLinks links a created/git_push branch-link to its PR (FEA-4377)", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedBranchPrFixture(store, "authored", "created", "git_push");

    const linked = await propagateAllBranchPrLinks(prisma, noopLog);

    assert.equal(linked, 1);
    assert.equal(await countSessionPrLinks(store, "authored"), 1);
  } finally {
    await close();
  }
});

async function seedStaleBranchPrLink(
  store: Store,
  sessionId: string
): Promise<void> {
  await store.query(
    `INSERT INTO session_artifact_links
       (id, session_id, artifact_id, relation, method, evidence, is_primary,
        status, extractor_version, observed_at, created_at)
     VALUES ($1, $2, $3, 'workspace', 'branch_pr_association', '{}', 0,
             'candidate', 1, $4, $4)`,
    [`stale-pr-link-${sessionId}`, sessionId, PR_ARTIFACT_ID, NOW]
  );
}

test("removeUnauthoredBranchPrLinks deletes a pre-gate link when the session has no authoring branch link (FEA-4377)", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedBranchPrFixture(store, "upgraded", "workspace", "start_branch");
    await seedStaleBranchPrLink(store, "upgraded");
    assert.equal(await countSessionPrLinks(store, "upgraded"), 1);

    const removed = await removeUnauthoredBranchPrLinks(prisma, noopLog);

    assert.equal(removed, 1);
    assert.equal(await countSessionPrLinks(store, "upgraded"), 0);

    assert.equal(await removeUnauthoredBranchPrLinks(prisma, noopLog), 0);
  } finally {
    await close();
  }
});

test("removeUnauthoredBranchPrLinks preserves a pre-gate link backed by an authoring branch link (FEA-4377)", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedBranchPrFixture(store, "real-author", "created", "git_push");
    await seedStaleBranchPrLink(store, "real-author");

    const removed = await removeUnauthoredBranchPrLinks(prisma, noopLog);

    assert.equal(removed, 0);
    assert.equal(await countSessionPrLinks(store, "real-author"), 1);
  } finally {
    await close();
  }
});

async function runPropagateBranchPrLinks(
  prisma: OpenTestPrisma["prisma"],
  sessionId: string
): Promise<void> {
  await prisma.write((client) =>
    client.$transaction((tx) => propagateBranchPrLinks(tx, sessionId, NOW))
  );
}

test("propagateBranchPrLinks (per-import) does NOT link a workspace/start_branch branch-link to a PR (FEA-4377)", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedBranchPrFixture(
      store,
      "import-workspace",
      "workspace",
      "start_branch"
    );

    await runPropagateBranchPrLinks(prisma, "import-workspace");

    assert.equal(await countSessionPrLinks(store, "import-workspace"), 0);
  } finally {
    await close();
  }
});

test("propagateBranchPrLinks (per-import) links a created/git_push branch-link to its PR (FEA-4377)", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedBranchPrFixture(store, "import-authored", "created", "git_push");

    await runPropagateBranchPrLinks(prisma, "import-authored");

    assert.equal(await countSessionPrLinks(store, "import-authored"), 1);
  } finally {
    await close();
  }
});

test("both propagators preserve links for default-looking observed branch evidence", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedBranchPrFixture(
      store,
      "default-looking-author",
      "created",
      "git_push",
      7,
      "main"
    );
    assert.equal(await propagateAllBranchPrLinks(prisma, noopLog), 1);
    assert.equal(await countSessionPrLinks(store, "default-looking-author"), 1);

    await store.query(
      "DELETE FROM session_artifact_links WHERE session_id = $1 AND artifact_id = $2",
      ["default-looking-author", PR_ARTIFACT_ID]
    );
    await runPropagateBranchPrLinks(prisma, "default-looking-author");
    assert.equal(await countSessionPrLinks(store, "default-looking-author"), 1);
  } finally {
    await close();
  }
});

test("pre-v7 write-method workspace link IS attributed across all propagators (source-gone fallback, FEA-4377)", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedBranchPrFixture(store, "v6-authored", "workspace", "git_push", 6);

    assert.equal(await propagateAllBranchPrLinks(prisma, noopLog), 1);
    assert.equal(await countSessionPrLinks(store, "v6-authored"), 1);

    assert.equal(await removeUnauthoredBranchPrLinks(prisma, noopLog), 0);
    assert.equal(await countSessionPrLinks(store, "v6-authored"), 1);
  } finally {
    await close();
  }
});

test("pre-v7 write-method workspace link IS attributed by the per-import propagator (FEA-4377)", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedBranchPrFixture(
      store,
      "v6-import-authored",
      "workspace",
      "git_commit",
      6
    );

    await runPropagateBranchPrLinks(prisma, "v6-import-authored");

    assert.equal(await countSessionPrLinks(store, "v6-import-authored"), 1);
  } finally {
    await close();
  }
});

test("pre-v7 READ-method workspace link is NOT attributed (fallback stays method-qualified, FEA-4377)", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedBranchPrFixture(store, "v6-read", "workspace", "git_checkout", 6);

    assert.equal(await propagateAllBranchPrLinks(prisma, noopLog), 0);
    assert.equal(await countSessionPrLinks(store, "v6-read"), 0);
  } finally {
    await close();
  }
});

test("ISS-6321: the branch→PR link upsert RETURNINGs only the link id", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedBranchPrFixture(store, "authored", "created", "git_push");
    const recorded = recordDesktopWrites(prisma);

    await linkBranchSessionsToPr(
      recorded.prisma,
      { id: BRANCH_ARTIFACT_ID, branch_name: BRANCH, git_dir: null },
      PR_NUMBER,
      REPO
    );

    const minted = await store.query<{ n: number }>(
      `SELECT COUNT(*) AS n FROM session_artifact_links
       WHERE session_id = $1 AND method = 'branch_pr_association'`,
      ["authored"]
    );
    assert.equal(
      Number(minted.rows[0]?.n ?? 0),
      1,
      "the fixture must actually drive the upsert"
    );
    assertNarrowedTo(
      recorded.only("sessionArtifactLink", "upsert"),
      { id: true },
      "linkBranchSessionsToPr"
    );
  } finally {
    await close();
  }
});
