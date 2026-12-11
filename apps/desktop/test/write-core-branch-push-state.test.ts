import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vitest";
import type { ArtifactRefRecord } from "../src/main/collectors/parsing/artifact-ref-record.js";
import { persistArtifactLinks } from "../src/main/database/artifact-link-persistence.js";
import { openTestDb } from "./agent-db-test-utils.js";

const REPO = "closedloop-ai/closedloop-ai";
const NOW = "2026-06-07T12:00:00.000Z";
const DROPPED_REF_WARNING = /dropped artifact ref for session missing-session/;
const BATCH_FALLBACK_WARNING =
  /batched upsert failed for session missing-session/;

function branchRef(input: {
  branchName: string;
  method: string;
  observedAt: string;
  relation?: ArtifactRefRecord["relation"];
}): ArtifactRefRecord {
  return {
    targetKind: "branch",
    targetIdentity: `${REPO}:${input.branchName}`,
    relation: input.relation ?? "created",
    method: input.method,
    evidence: "{}",
    observedAt: input.observedAt,
    confidence: "url_match",
    extractorVersion: 7,
    isPrimary: false,
    repoFullName: REPO,
    branchName: input.branchName,
  };
}

type TestDb = Awaited<ReturnType<typeof openTestDb>>;

async function insertSession(db: TestDb, sessionId: string): Promise<void> {
  await db.run(
    `INSERT INTO sessions (id, status, started_at, updated_at, harness, billing_mode)
     VALUES ($1, 'completed', $2, $2, 'claude', 'metered_api')`,
    sessionId,
    NOW
  );
}

async function persist(
  db: TestDb,
  sessionId: string,
  refs: ArtifactRefRecord[]
): Promise<void> {
  await db.prisma.write((client) =>
    client.$transaction((tx) =>
      persistArtifactLinks(tx, sessionId, refs, NOW, () => {})
    )
  );
}

async function readPushState(
  db: TestDb,
  branchName: string
): Promise<{ first_pushed_at: string | null; push_source: string | null }> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    { first_pushed_at: string | null; push_source: string | null }[]
  >(
    "SELECT first_pushed_at, push_source FROM artifacts WHERE kind = 'branch' AND branch_name = $1",
    branchName
  );
  if (rows.length !== 1) {
    throw new Error(`expected one branch artifact for ${branchName}`);
  }
  return rows[0];
}

test("push-method branch link sets first_pushed_at + push_source='session', earliest push wins, later never advances, reparse is idempotent", async () => {
  const dir = mkdtempSync(join(tmpdir(), "write-core-push-state-"));
  const db = await openTestDb(dir);
  try {
    await insertSession(db, "push-a");
    await insertSession(db, "push-b");

    await persist(db, "push-a", [
      branchRef({
        branchName: "feat/x",
        method: "git_push",
        observedAt: "2026-06-07T12:02:00.000Z",
      }),
    ]);
    let state = await readPushState(db, "feat/x");
    assert.equal(state.first_pushed_at, "2026-06-07T12:02:00.000Z");
    assert.equal(state.push_source, "session");

    await persist(db, "push-b", [
      branchRef({
        branchName: "feat/x",
        method: "git_push",
        observedAt: "2026-06-07T12:01:00.000Z",
      }),
    ]);
    state = await readPushState(db, "feat/x");
    assert.equal(state.first_pushed_at, "2026-06-07T12:01:00.000Z");
    assert.equal(state.push_source, "session");

    await persist(db, "push-a", [
      branchRef({
        branchName: "feat/x",
        method: "gh_pr_create",
        observedAt: "2026-06-07T12:09:00.000Z",
      }),
    ]);
    state = await readPushState(db, "feat/x");
    assert.equal(state.first_pushed_at, "2026-06-07T12:01:00.000Z");

    await db.run(
      "DELETE FROM session_artifact_links WHERE session_id = $1",
      "push-b"
    );
    await persist(db, "push-b", [
      branchRef({
        branchName: "feat/x",
        method: "git_push",
        observedAt: "2026-06-07T12:01:00.000Z",
      }),
    ]);
    state = await readPushState(db, "feat/x");
    assert.equal(state.first_pushed_at, "2026-06-07T12:01:00.000Z");
    assert.equal(state.push_source, "session");
  } finally {
    await db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("FEA-2788: a swallowed row-level upsert failure emits one warning per dropped ref instead of failing silently", async () => {
  const dir = mkdtempSync(join(tmpdir(), "write-core-swallow-log-"));
  const db = await openTestDb(dir);
  try {
    const warnings: string[] = [];
    const refs = [
      branchRef({
        branchName: "feat/orphan-a",
        method: "git_push",
        observedAt: NOW,
      }),
      branchRef({
        branchName: "feat/orphan-b",
        method: "git_push",
        observedAt: NOW,
      }),
    ];
    const { captured } = await db.prisma.write((client) =>
      client.$transaction((tx) =>
        persistArtifactLinks(tx, "missing-session", refs, NOW, (msg) =>
          warnings.push(msg)
        )
      )
    );
    assert.equal(captured, 0);
    const batchWarnings = warnings.filter((w) =>
      BATCH_FALLBACK_WARNING.test(w)
    );
    const droppedWarnings = warnings.filter((w) => DROPPED_REF_WARNING.test(w));
    assert.equal(batchWarnings.length, 1);
    assert.equal(droppedWarnings.length, refs.length);
    assert.equal(
      warnings.length,
      batchWarnings.length + droppedWarnings.length
    );
  } finally {
    await db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("commit-only branch link never sets push state (marker stays null)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "write-core-commit-only-"));
  const db = await openTestDb(dir);
  try {
    await insertSession(db, "commit-only");
    await persist(db, "commit-only", [
      branchRef({
        branchName: "feat/commit-only",
        method: "git_commit",
        observedAt: "2026-06-07T12:03:00.000Z",
      }),
    ]);
    const state = await readPushState(db, "feat/commit-only");
    assert.equal(state.first_pushed_at, null);
    assert.equal(state.push_source, null);
  } finally {
    await db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

const PR_URL = `https://github.com/${REPO}/pull/2302`;

function createdPrRef(input: {
  branchName?: string;
  relation?: ArtifactRefRecord["relation"];
  baseRef?: string;
}): ArtifactRefRecord {
  return {
    targetKind: "pull_request",
    targetIdentity: `${REPO}#2302`,
    relation: input.relation ?? "created",
    method:
      input.relation === "referenced"
        ? "pr_url_in_tool_use"
        : "pr_create_output",
    evidence: "{}",
    observedAt: NOW,
    confidence: "url_match",
    extractorVersion: 9,
    isPrimary: false,
    repoFullName: REPO,
    prNumber: 2302,
    prUrl: PR_URL,
    branchName: input.branchName,
    ...(input.baseRef ? { baseRef: input.baseRef } : {}),
  };
}

async function readArtifactBaseRef(db: TestDb): Promise<string | null> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    { base_ref: string | null }[]
  >(
    "SELECT base_ref FROM artifacts WHERE kind = 'pull_request' AND pr_number = 2302"
  );
  if (rows.length !== 1) {
    throw new Error("expected one pull_request artifact");
  }
  return rows[0].base_ref;
}

test("ISS-8175: a created PR ref fills artifacts.base_ref, fill-only, and only for a create", async () => {
  const dir = mkdtempSync(join(tmpdir(), "write-core-pr-base-"));
  const db = await openTestDb(dir);
  try {
    await insertSession(db, "creator");
    await insertSession(db, "referencer");

    await persist(db, "creator", [createdPrRef({ branchName: "feat/x" })]);
    assert.equal(await readArtifactBaseRef(db), null);

    await persist(db, "creator", [
      createdPrRef({ branchName: "feat/x", baseRef: "release/2026-08" }),
    ]);
    assert.equal(await readArtifactBaseRef(db), "release/2026-08");

    await persist(db, "creator", [
      createdPrRef({ branchName: "feat/x", baseRef: "main" }),
    ]);
    assert.equal(await readArtifactBaseRef(db), "release/2026-08");

    await db.run(
      "DELETE FROM session_artifact_links WHERE session_id = $1",
      "creator"
    );
    await persist(db, "creator", [createdPrRef({ branchName: "feat/x" })]);
    assert.equal(await readArtifactBaseRef(db), "release/2026-08");
  } finally {
    await db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("ISS-8175: a referenced PR ref never writes artifacts.base_ref", async () => {
  const dir = mkdtempSync(join(tmpdir(), "write-core-pr-base-ref-only-"));
  const db = await openTestDb(dir);
  try {
    await insertSession(db, "referencer");
    await persist(db, "referencer", [
      createdPrRef({ relation: "referenced", baseRef: "main" }),
    ]);
    assert.equal(await readArtifactBaseRef(db), null);
  } finally {
    await db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

async function insertPullRequestRow(
  db: TestDb,
  sessionId: string,
  branchName: string | null
): Promise<void> {
  await db.run(
    `INSERT INTO pull_requests
       (id, session_id, pr_url, pr_number, repo_full_name, branch_name,
        harness, observed_at, created_at)
     VALUES ($1, $2, $3, 2302, $4, $5, 'claude', $6, $6)`,
    `pr-row-${sessionId}`,
    sessionId,
    PR_URL,
    REPO,
    branchName,
    NOW
  );
}

async function readPrBranch(
  db: TestDb,
  sessionId: string
): Promise<string | null> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    { branch_name: string | null }[]
  >(
    "SELECT branch_name FROM pull_requests WHERE session_id = $1 AND pr_url = $2",
    sessionId,
    PR_URL
  );
  if (rows.length !== 1) {
    throw new Error(`expected one pull_requests row for ${sessionId}`);
  }
  return rows[0].branch_name;
}

test("backfill fills a null pull_requests.branch_name from the re-derived created-PR head ref", async () => {
  const dir = mkdtempSync(join(tmpdir(), "write-core-pr-head-"));
  const db = await openTestDb(dir);
  try {
    await insertSession(db, "worktree-creator");
    await insertPullRequestRow(db, "worktree-creator", null);
    await persist(db, "worktree-creator", [
      createdPrRef({ branchName: "feat/fea-2430" }),
    ]);
    assert.equal(await readPrBranch(db, "worktree-creator"), "feat/fea-2430");
  } finally {
    await db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("fill-only: an existing pull_requests.branch_name is never clobbered", async () => {
  const dir = mkdtempSync(join(tmpdir(), "write-core-pr-head-keep-"));
  const db = await openTestDb(dir);
  try {
    await insertSession(db, "already-attributed");
    await insertPullRequestRow(db, "already-attributed", "feat/enriched-truth");
    await persist(db, "already-attributed", [
      createdPrRef({ branchName: "feat/rederived-differs" }),
    ]);
    assert.equal(
      await readPrBranch(db, "already-attributed"),
      "feat/enriched-truth"
    );
  } finally {
    await db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("only a created PR head fills, including a default-looking observed name", async () => {
  const dir = mkdtempSync(join(tmpdir(), "write-core-pr-head-skip-"));
  const db = await openTestDb(dir);
  try {
    await insertSession(db, "referencer");
    await insertPullRequestRow(db, "referencer", null);
    await persist(db, "referencer", [
      createdPrRef({ relation: "referenced", branchName: "feat/not-mine" }),
      createdPrRef({ branchName: undefined }),
    ]);
    assert.equal(await readPrBranch(db, "referencer"), null);
    await persist(db, "referencer", [createdPrRef({ branchName: "main" })]);
    assert.equal(await readPrBranch(db, "referencer"), "main");
  } finally {
    await db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("another session's pull_requests row for the same PR is untouched", async () => {
  const dir = mkdtempSync(join(tmpdir(), "write-core-pr-head-scope-"));
  const db = await openTestDb(dir);
  try {
    await insertSession(db, "creator");
    await insertSession(db, "bystander");
    await insertPullRequestRow(db, "creator", null);
    await insertPullRequestRow(db, "bystander", null);
    await persist(db, "creator", [
      createdPrRef({ branchName: "feat/fea-2430" }),
    ]);
    assert.equal(await readPrBranch(db, "creator"), "feat/fea-2430");
    assert.equal(await readPrBranch(db, "bystander"), null);
  } finally {
    await db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
