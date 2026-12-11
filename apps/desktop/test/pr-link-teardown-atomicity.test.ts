import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import type { NormalizedSession } from "../src/main/collectors/types.js";
import type { SqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { openTestDb } from "./agent-db-test-utils.js";
import { makePopulatedSession } from "./normalized-session-test-utils.js";
import {
  selectedSince,
  updatedAtOf,
} from "./session-sync-cursor-test-utils.js";

const SESSION_ID = "iss8905-session";
const REBUILD_SESSION_ID = "iss8905-rebuild-session";

const NORMALIZED_PR_METHOD = "normalized_pr";
const PR_URL_IN_TOOL_USE_METHOD = "pr_url_in_tool_use";
const PR_CREATE_OUTPUT_METHOD = "pr_create_output";

const PR_REPO = "closedloop-ai/closedloop-ai";
const PR_NUMBER = 8905;
const PR_URL = `https://github.com/${PR_REPO}/pull/${PR_NUMBER}`;

const COMMIT_SHA_CORRELATION_METHOD = "commit_sha_correlation";

const LIVE_FILE_MTIME_MS = Date.parse("2026-06-07T11:59:00.000Z");
const FIRST_IMPORT_AT = "2026-06-07T12:00:00.000Z";
const BLOCKED_IMPORT_AT = "2026-06-07T12:01:00.000Z";
const RETRY_IMPORT_AT = "2026-06-07T12:02:00.000Z";

const BLOCK_WATERMARK_TRIGGER = "iss8905_block_watermark_advance";
const BLOCK_PR_LINK_INSERT_TRIGGER = "iss8905_block_pr_link_insert";
const ARTIFACT_LINKS = "session_artifact_links";

const SILENT_RETIREMENT_TEST =
  "ISS-8905: a retired PR link survives a failed pull-requests group and is still published on the next pass";

type Db = SqliteAgentDatabase;

type PrLinkRow = { relation: string; method: string };

function baseSession(sessionId: string): NormalizedSession {
  return makePopulatedSession({
    sessionId,
    fileModifiedAt: LIVE_FILE_MTIME_MS,
  });
}

function prLinkedSession(sessionId = SESSION_ID): NormalizedSession {
  const base = baseSession(sessionId);
  return {
    ...base,
    artifacts: {
      ...base.artifacts,
      prs: [{ number: String(PR_NUMBER), repo: PR_REPO }],
    },
  };
}

function terminalPrLinkedSession(sessionId: string): NormalizedSession {
  return { ...prLinkedSession(sessionId), fileModifiedAt: null };
}

function prReferencedInToolUseSession(
  sessionId = SESSION_ID
): NormalizedSession {
  const linked = prLinkedSession(sessionId);
  return {
    ...linked,
    toolUses: [
      {
        id: "toolu_git_log_1",
        providerToolUseId: "toolu_git_log_1",
        name: "Bash",
        kind: "builtin",
        timestamp: "2026-06-07T10:00:01.000Z",
        input: { command: "git log --oneline -1" },
        output: `abc1234 Land the change (${PR_URL})`,
      },
    ],
  };
}

function terminalPrReferencedInToolUseSession(
  sessionId: string
): NormalizedSession {
  return { ...prReferencedInToolUseSession(sessionId), fileModifiedAt: null };
}

function prCreatedInToolUseSession(): NormalizedSession {
  const linked = prLinkedSession(SESSION_ID);
  return {
    ...linked,
    toolUses: [
      {
        id: "toolu_pr_create_1",
        providerToolUseId: "toolu_pr_create_1",
        name: "Bash",
        kind: "builtin",
        timestamp: "2026-06-07T10:00:01.000Z",
        input: { command: "gh pr create --fill" },
        output: `Creating pull request...\n${PR_URL}`,
      },
    ],
  };
}

function write(db: Db, sql: string, ...params: unknown[]): Promise<unknown> {
  return db.prisma.write((client) => client.$executeRawUnsafe(sql, ...params));
}

function prLinkRows(db: Db, sessionId = SESSION_ID): Promise<PrLinkRow[]> {
  return db.prisma.client.$queryRawUnsafe<PrLinkRow[]>(
    `SELECT sal.relation AS relation, sal.method AS method
       FROM ${ARTIFACT_LINKS} sal
       JOIN artifacts a ON a.id = sal.artifact_id
      WHERE sal.session_id = $1 AND a.kind = 'pull_request'
      ORDER BY sal.relation, sal.method`,
    sessionId
  );
}

function allLinkRows(db: Db, sessionId: string): Promise<PrLinkRow[]> {
  return db.prisma.client.$queryRawUnsafe<PrLinkRow[]>(
    `SELECT relation, method FROM ${ARTIFACT_LINKS}
      WHERE session_id = $1 ORDER BY relation, method, artifact_id`,
    sessionId
  );
}

async function withDb(
  run: (db: Db, setClock: (at: string) => void) => Promise<void>
) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss8905-"));
  let clock = FIRST_IMPORT_AT;
  const db = await openTestDb(
    dir,
    { now: () => clock },
    { allowImportFailures: true }
  );
  try {
    await run(db, (at: string) => {
      clock = at;
    });
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}

type SeededState = {
  prLinks: PrLinkRow[];
  updatedAt: string;
  owedToCloud: string[];
};

const DELIVERED_SEED: SeededState = {
  prLinks: [{ relation: "referenced", method: NORMALIZED_PR_METHOD }],
  updatedAt: FIRST_IMPORT_AT,
  owedToCloud: [],
};

async function seedDeliveredPrLink(db: Db): Promise<SeededState> {
  await db.importer.importSession(prLinkedSession(), "claude");
  return {
    prLinks: await prLinkRows(db),
    updatedAt: await updatedAtOf(db, SESSION_ID),
    owedToCloud: await selectedSince(db, FIRST_IMPORT_AT, [SESSION_ID]),
  };
}

async function mintCommitShaCorrelationLink(db: Db): Promise<void> {
  const [artifact] = await db.prisma.client.$queryRawUnsafe<{ id: string }[]>(
    "SELECT id FROM artifacts WHERE kind = 'pull_request' AND pr_number = $1",
    PR_NUMBER
  );
  await write(
    db,
    `INSERT INTO ${ARTIFACT_LINKS}
       (id, session_id, artifact_id, relation, method, evidence, is_primary,
        status, extractor_version, observed_at, created_at)
     VALUES ($1, $2, $3, 'created', $4, '{}', 0, 'confirmed', 1, $5, $5)`,
    "iss8905-correlated-link",
    SESSION_ID,
    artifact?.id,
    COMMIT_SHA_CORRELATION_METHOD,
    FIRST_IMPORT_AT
  );
}

const CORRELATED_LINK: PrLinkRow = {
  relation: "created",
  method: COMMIT_SHA_CORRELATION_METHOD,
};
const MINTED_PR_LINK: PrLinkRow = {
  relation: "referenced",
  method: NORMALIZED_PR_METHOD,
};

test(SILENT_RETIREMENT_TEST, async () => {
  await withDb(async (db, setClock) => {
    assert.deepEqual(await seedDeliveredPrLink(db), DELIVERED_SEED);
    await mintCommitShaCorrelationLink(db);

    await write(
      db,
      `CREATE TRIGGER ${BLOCK_WATERMARK_TRIGGER}
       BEFORE UPDATE OF updated_at ON sessions
       FOR EACH ROW WHEN NEW.id = '${SESSION_ID}' AND NEW.updated_at IS NOT OLD.updated_at
       BEGIN SELECT RAISE(ABORT, 'ISS-8905 injected watermark failure'); END`
    );
    setClock(BLOCKED_IMPORT_AT);
    const blocked = await db.importer.importSession(
      prLinkedSession(),
      "claude"
    );
    await write(db, `DROP TRIGGER ${BLOCK_WATERMARK_TRIGGER}`);

    assert.deepEqual(
      blocked.failedGroups,
      ["pull_requests"],
      "the group that deletes the PR slice is the group that fails — shared fate"
    );
    assert.deepEqual(
      await prLinkRows(db),
      [CORRELATED_LINK, MINTED_PR_LINK],
      "the teardown rolled back WITH its failed bump: the row is still there, so the next pass can still observe the retirement"
    );
    assert.equal(
      await updatedAtOf(db, SESSION_ID),
      FIRST_IMPORT_AT,
      "nothing durable changed, so nothing is owed to the cursor"
    );

    setClock(RETRY_IMPORT_AT);
    await db.importer.importSession(prLinkedSession(), "claude");

    assert.deepEqual(
      await prLinkRows(db),
      [CORRELATED_LINK],
      "the retry re-derives the retirement and clears the phase's own slice"
    );
    assert.equal(
      await updatedAtOf(db, SESSION_ID),
      RETRY_IMPORT_AT,
      "the retirement reaches the cursor on the retry — the cloud must not keep a link the machine no longer has"
    );
    assert.deepEqual(
      await selectedSince(db, FIRST_IMPORT_AT, [SESSION_ID]),
      [SESSION_ID],
      "the incremental scan must re-select the session so the retired link is unpublished"
    );
  });
});

test("ISS-8905: a failed pull-requests group leaves the PR-owned slice exactly as it found it", async () => {
  await withDb(async (db, setClock) => {
    assert.deepEqual(await seedDeliveredPrLink(db), DELIVERED_SEED);

    await write(
      db,
      `CREATE TRIGGER ${BLOCK_PR_LINK_INSERT_TRIGGER}
       BEFORE INSERT ON ${ARTIFACT_LINKS}
       FOR EACH ROW WHEN NEW.session_id = '${SESSION_ID}'
         AND NEW.method = '${NORMALIZED_PR_METHOD}'
       BEGIN SELECT RAISE(ABORT, 'ISS-8905 injected pull-requests failure'); END`
    );
    setClock(BLOCKED_IMPORT_AT);
    const blocked = await db.importer.importSession(
      prLinkedSession(),
      "claude"
    );
    await write(db, `DROP TRIGGER ${BLOCK_PR_LINK_INSERT_TRIGGER}`);

    assert.deepEqual(
      blocked.failedGroups,
      ["pull_requests"],
      "only the pull-requests group may fail"
    );
    assert.deepEqual(
      await prLinkRows(db),
      [{ relation: "referenced", method: NORMALIZED_PR_METHOD }],
      "delete-and-restore are all-or-nothing: a failed group must not leave the row deleted"
    );
    assert.equal(
      await updatedAtOf(db, SESSION_ID),
      FIRST_IMPORT_AT,
      "a rolled-back change owes no bump — and needs no compensating one"
    );
  });
});

test("ISS-8905: a stale PR link on the SAME relation is claimed by the extractor, not collided with", async () => {
  await withDb(async (db, setClock) => {
    assert.deepEqual(await seedDeliveredPrLink(db), DELIVERED_SEED);

    setClock(RETRY_IMPORT_AT);
    const result = await db.importer.importSession(
      prReferencedInToolUseSession(),
      "claude"
    );

    assert.equal(
      result.failedGroups,
      undefined,
      "the surviving stale row must not violate the unique (session, artifact, relation)"
    );
    assert.deepEqual(
      await prLinkRows(db),
      [{ relation: "referenced", method: PR_URL_IN_TOOL_USE_METHOD }],
      "exactly one link, claimed by the extractor: the stale row neither survived alongside it nor shadowed it"
    );
  });
});

test("ISS-8905: a stale PR link on a DIFFERENT relation is retired by the phase's own teardown, not left to accumulate", async () => {
  await withDb(async (db, setClock) => {
    assert.deepEqual(await seedDeliveredPrLink(db), DELIVERED_SEED);

    setClock(RETRY_IMPORT_AT);
    const result = await db.importer.importSession(
      prCreatedInToolUseSession(),
      "claude"
    );

    assert.equal(
      result.failedGroups,
      undefined,
      "no group may fail on the coexisting-rows interleaving"
    );
    assert.deepEqual(
      await prLinkRows(db),
      [{ relation: "created", method: PR_CREATE_OUTPUT_METHOD }],
      "the extractor's created link is the only survivor — the stale referenced row was torn down, not accumulated beside it"
    );
  });
});

test("ISS-8905: the phase's own teardown re-mints the link rather than letting the stale row shadow it", async () => {
  await withDb(async (db, setClock) => {
    assert.deepEqual(await seedDeliveredPrLink(db), DELIVERED_SEED);

    const staleObservedAt = "1999-01-01T00:00:00.000Z";
    await write(
      db,
      `UPDATE ${ARTIFACT_LINKS} SET observed_at = $1
        WHERE session_id = $2 AND method = $3`,
      staleObservedAt,
      SESSION_ID,
      NORMALIZED_PR_METHOD
    );

    setClock(RETRY_IMPORT_AT);
    await db.importer.importSession(prLinkedSession(), "claude");

    const observedAt = await db.prisma.client.$queryRawUnsafe<
      { observed_at: string }[]
    >(
      `SELECT observed_at FROM ${ARTIFACT_LINKS}
        WHERE session_id = $1 AND method = $2`,
      SESSION_ID,
      NORMALIZED_PR_METHOD
    );
    assert.equal(observedAt.length, 1, "the link is still a single row");
    assert.notEqual(
      observedAt[0]?.observed_at,
      staleObservedAt,
      "the row was torn down and re-minted — a shadowed mint would have left the sentinel"
    );
  });
});

test("ISS-8905: the single-transaction rebuild path produces the same links as the isolated import path", async () => {
  await withDb(async (db, setClock) => {
    await db.importer.importSession(
      terminalPrLinkedSession(SESSION_ID),
      "claude"
    );
    await db.importer.importSession(
      terminalPrLinkedSession(REBUILD_SESSION_ID),
      "claude"
    );

    setClock(RETRY_IMPORT_AT);
    await db.importer.importSession(
      terminalPrReferencedInToolUseSession(SESSION_ID),
      "claude"
    );
    const rebuilt = await db.rebuildSessionFromParse(
      terminalPrReferencedInToolUseSession(REBUILD_SESSION_ID),
      "claude"
    );

    assert.equal(rebuilt.rebuilt, true, "the rebuild must have run");
    assert.deepEqual(
      await allLinkRows(db, REBUILD_SESSION_ID),
      await allLinkRows(db, SESSION_ID),
      "the rebuild path is behavior-neutral under the moved teardown"
    );
    assert.deepEqual(
      await prLinkRows(db, REBUILD_SESSION_ID),
      [{ relation: "referenced", method: PR_URL_IN_TOOL_USE_METHOD }],
      "and both landed on the extractor's claim, not a surviving stale row"
    );
  });
});
