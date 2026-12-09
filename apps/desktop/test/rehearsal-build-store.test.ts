import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import {
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationKind,
} from "@repo/api/src/types/agent-component-invocation";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { afterAll, describe, test } from "vitest";
import {
  assertBackfillsClean,
  assertHarnessCaptured,
  assertOwnerIdentityClaimed,
  claimRehearsalOwnerIdentity,
  collectSessionStates,
  injectMissingSourceFixture,
  listStagedClaudeMains,
  listStagedCodexRollouts,
  REHEARSAL_BACKFILL,
  REHEARSAL_NOW_ISO,
  REHEARSAL_UNOWNED_SESSION_PREDICATE,
  runRehearsalBackfills,
  stageCorpusIntoTemp,
} from "../scripts/rehearsal-build-store.js";
import { sessionIdFromRolloutPath } from "../src/main/collectors/codex/codex-home.js";
import { listDossierDirs } from "../src/main/collectors/golden/corpus-layout.js";
import { DESKTOP_AGENT_STATUS } from "../src/main/database/db-constants.js";
import { UNOWNED_SESSION_PREDICATE } from "../src/main/database/session-owner-identity.js";
import type { SqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { insertInvocations } from "./agent-components-test-fixtures.js";
import { openTestDb } from "./agent-db-test-utils.js";

const SQLITE_MASTER_PROBE = "sqlite_master";
const INVOCATION_SUBQUERY = "FROM agent_component_invocations i";
const ZERO_INVOCATION_FALLBACK = "0 AS invocationCount";
const INVOCATION_TABLE = "agent_component_invocations";
const BRANCH_LINK_TABLE = "session_artifact_links";
const ARTIFACT_TABLE = "artifacts";
const BRANCH_ARTIFACT_JOIN = "art.kind = 'branch'";
const ZERO_BRANCH_FALLBACK = "0 AS branchCount";
const OWNER_IDENTITY_EXPRESSION =
  "((s.user_id IS NOT NULL) + (s.organization_id IS NOT NULL))";
const RE_UNOWNED_PREDICATE = /user_id IS NULL AND organization_id IS NULL/;

const tempDirs: string[] = [];

afterAll(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeStagingDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "iss5303-rehearsal-staging-"));
  tempDirs.push(dir);
  return dir;
}

function writeDossier(
  stagingDir: string,
  sessionId: string,
  files: string[]
): void {
  const dir = join(stagingDir, sessionId);
  mkdirSync(dir, { recursive: true });
  for (const file of files) {
    writeFileSync(join(dir, file), "");
  }
}

function fakeDb(respond: (sql: string) => unknown[]): {
  db: SqliteAgentDatabase;
  queries: string[];
} {
  const queries: string[] = [];
  const client = {
    $queryRawUnsafe: (sql: string) => {
      queries.push(sql);
      return Promise.resolve(respond(sql));
    },
  };
  return {
    db: { prisma: { client } } as unknown as SqliteAgentDatabase,
    queries,
  };
}

describe("listStagedClaudeMains", () => {
  test("returns the Claude mains and skips codex, opencode and scaffolding", () => {
    const stagingDir = makeStagingDir();
    writeDossier(stagingDir, "aaa", ["aaa.jsonl"]);
    writeDossier(stagingDir, "bbb", ["rollout-2026-01-01T00-00-00-bbb.jsonl"]);
    writeDossier(stagingDir, "ccc", ["opencode.db"]);
    writeDossier(stagingDir, "zzz", ["zzz.jsonl"]);
    writeDossier(stagingDir, "_templates", ["dossier.md"]);
    writeDossier(stagingDir, ".hidden", ["config"]);
    writeFileSync(join(stagingDir, "loose.txt"), "");

    assert.deepEqual(listStagedClaudeMains(stagingDir), [
      join(stagingDir, "aaa", "aaa.jsonl"),
      join(stagingDir, "zzz", "zzz.jsonl"),
    ]);
  });

  test("fails loudly on a dossier with no recognizable transcript", () => {
    const stagingDir = makeStagingDir();
    writeDossier(stagingDir, "ddd", ["notes.txt"]);

    assert.throws(
      () => listStagedClaudeMains(stagingDir),
      (error: Error) =>
        error.message.includes("ddd") &&
        error.message.includes("expected raw/ddd.jsonl")
    );
  });

  test("returns nothing for a staging dir that was never created", () => {
    const stagingDir = makeStagingDir();

    assert.deepEqual(listStagedClaudeMains(join(stagingDir, "absent")), []);
  });
});

describe("listStagedCodexRollouts", () => {
  test("returns every codex rollout and skips claude, opencode and scaffolding", () => {
    const stagingDir = makeStagingDir();
    writeDossier(stagingDir, "aaa", ["aaa.jsonl"]);
    writeDossier(stagingDir, "bbb", [
      "rollout-2026-01-01T00-00-00-bbb.jsonl",
      "rollout-2026-01-01T00-00-01-bbb-child.jsonl",
    ]);
    writeDossier(stagingDir, "ccc", ["opencode.db"]);
    writeDossier(stagingDir, "_templates", ["dossier.md"]);

    assert.deepEqual(listStagedCodexRollouts(stagingDir), [
      join(stagingDir, "bbb", "rollout-2026-01-01T00-00-00-bbb.jsonl"),
      join(stagingDir, "bbb", "rollout-2026-01-01T00-00-01-bbb-child.jsonl"),
    ]);
  });

  test("the codex id extractor resolves each staged dossier's rollout, where the claude one resolves none", () => {
    const stagingDir = stageCorpusIntoTemp();
    tempDirs.push(stagingDir);
    const rollouts = listStagedCodexRollouts(stagingDir);
    const rolloutDirs = new Set(rollouts.map((r) => dirname(r)));
    const codexDossierIds = new Set(
      listDossierDirs(stagingDir)
        .filter((d) => rolloutDirs.has(d.dir))
        .map((d) => d.sessionId)
    );
    assert.ok(
      codexDossierIds.size > 0,
      "the frozen corpus must carry codex dossiers or this harness is untested"
    );

    const codexResolved = new Set(rollouts.map(sessionIdFromRolloutPath));
    const naiveResolved = new Set(rollouts.map((r) => basename(r, ".jsonl")));
    for (const id of codexDossierIds) {
      assert.ok(
        codexResolved.has(id),
        `codex extractor resolved no staged rollout to dossier ${id}`
      );
      assert.ok(
        !naiveResolved.has(id),
        `the naive claude extractor resolved dossier ${id} — this test can no longer tell the two apart`
      );
    }
  });
});

describe("assertHarnessCaptured", () => {
  test("passes when the harness captured something", () => {
    assert.doesNotThrow(() =>
      assertHarnessCaptured(REHEARSAL_BACKFILL.ActivitySegments, "codex", 11, {
        scanned: 11,
        captured: 11,
      })
    );
  });

  test("fires on scanned=0, the shape total id drift actually produces", () => {
    assert.throws(
      () =>
        assertHarnessCaptured(
          REHEARSAL_BACKFILL.ActivitySegments,
          "codex",
          17,
          {
            scanned: 0,
            captured: 0,
          }
        ),
      (error: Error) =>
        error.message.includes("codex") &&
        error.message.includes(REHEARSAL_BACKFILL.ActivitySegments) &&
        error.message.includes("17 staged transcript(s)") &&
        error.message.includes("covered in name only")
    );
  });

  test("fires on scanned>0 with nothing captured", () => {
    assert.throws(() =>
      assertHarnessCaptured(REHEARSAL_BACKFILL.ActivitySegments, "claude", 16, {
        scanned: 16,
        captured: 0,
      })
    );
  });

  test("fires on an artifact-link pass that scanned everything and captured nothing", () => {
    assert.throws(
      () =>
        assertHarnessCaptured(REHEARSAL_BACKFILL.ArtifactLinks, "codex", 11, {
          scanned: 11,
          captured: 0,
        }),
      (error: Error) =>
        error.message.includes(REHEARSAL_BACKFILL.ArtifactLinks) &&
        error.message.includes("extraction regression")
    );
  });

  test("the two backfills are guarded independently", () => {
    assert.doesNotThrow(() =>
      assertHarnessCaptured(REHEARSAL_BACKFILL.ArtifactLinks, "claude", 16, {
        scanned: 16,
        captured: 186,
      })
    );
    assert.throws(
      () =>
        assertHarnessCaptured(
          REHEARSAL_BACKFILL.ActivitySegments,
          "claude",
          16,
          { scanned: 16, captured: 0 }
        ),
      (error: Error) =>
        error.message.includes(REHEARSAL_BACKFILL.ActivitySegments) &&
        !error.message.includes(REHEARSAL_BACKFILL.ArtifactLinks)
    );
  });
});

describe("stageCorpusIntoTemp", () => {
  test("stages the real frozen corpus and yields exactly its Claude mains", () => {
    const stagingDir = stageCorpusIntoTemp();
    tempDirs.push(stagingDir);

    const dossiers = listDossierDirs(stagingDir);
    const mains = listStagedClaudeMains(stagingDir);
    const expected = dossiers
      .filter(({ sessionId, dir }) => {
        const files = readdirSync(dir);
        return (
          files.includes(`${sessionId}.jsonl`) &&
          !files.some((file) => file.endsWith(".db")) &&
          !files.some((file) => file.startsWith("rollout-"))
        );
      })
      .map(({ sessionId, dir }) => join(dir, `${sessionId}.jsonl`));

    assert.ok(dossiers.length > 0, "the staged corpus has no dossiers at all");
    assert.ok(mains.length > 0, "the staged corpus has no Claude dossiers");
    assert.ok(
      mains.length < dossiers.length,
      "the frozen corpus holds codex and opencode dossiers that must be filtered out; if that is no longer true, this assertion is the thing to revisit"
    );
    assert.deepEqual(mains, expected);
    for (const main of mains) {
      assert.ok(existsSync(main), `staged main ${main} does not exist`);
      assert.equal(basename(main), `${basename(dirname(main))}.jsonl`);
    }
  });
});

describe("runRehearsalBackfills", () => {
  test("refuses to run over an empty file list, without touching the store", () => {
    const stagingDir = makeStagingDir();
    writeDossier(stagingDir, "cdx", ["rollout-2026-01-01T00-00-00-cdx.jsonl"]);
    let databaseTouched = false;
    const db = {
      get prisma(): never {
        databaseTouched = true;
        throw new Error("the vacuity guard let the backfills reach the store");
      },
    } as unknown as SqliteAgentDatabase;

    return assert
      .rejects(
        () => runRehearsalBackfills(db, stagingDir, () => undefined),
        (error: Error) =>
          error.message.includes("no staged claude transcripts") &&
          error.message.includes("pass vacuously")
      )
      .then(() => {
        assert.equal(databaseTouched, false);
      });
  });
});

describe("assertBackfillsClean", () => {
  test("accepts a run with no per-file errors", () => {
    assert.doesNotThrow(() => assertBackfillsClean({ errors: 0, scanned: 30 }));
  });

  test("names both counters when a backfill reported per-file errors", () => {
    assert.throws(
      () => assertBackfillsClean({ errors: 2, scanned: 30 }),
      (error: Error) =>
        error.message.includes("2 per-file error(s)") &&
        error.message.includes("30 scanned")
    );
  });

  test("does not treat a zero-scan run as an error", () => {
    assert.doesNotThrow(() => assertBackfillsClean({ errors: 0, scanned: 0 }));
  });
});

describe("collectSessionStates", () => {
  test("ISS-9284: snapshots a count for every consuming view, per session", async () => {
    const { db, queries } = fakeDb((sql) =>
      sql.includes(SQLITE_MASTER_PROBE)
        ? [
            { name: INVOCATION_TABLE },
            { name: BRANCH_LINK_TABLE },
            { name: ARTIFACT_TABLE },
          ]
        : [
            {
              id: "s1",
              dataRevision: 61n,
              invocationCount: 52n,
              branchCount: 3n,
              ownerCount: 2n,
              ownerUserId: "user-a",
              ownerOrganizationId: "org-a",
              analyticsCount: 1n,
            },
            {
              id: "s2",
              dataRevision: 60n,
              invocationCount: 0n,
              branchCount: 0n,
              ownerCount: 0n,
              analyticsCount: 0n,
            },
          ]
    );

    const states = await collectSessionStates(db);

    assert.deepEqual(states, [
      {
        id: "s1",
        dataRevision: 61,
        projections: { sessions: 52, branches: 3, owner: 2, aggregate: 1 },
        ownerIdentity: { userId: "user-a", organizationId: "org-a" },
      },
      {
        id: "s2",
        dataRevision: 60,
        projections: { sessions: 0, branches: 0, owner: 0, aggregate: 0 },
        ownerIdentity: { userId: null, organizationId: null },
      },
    ]);
    assert.ok(
      queries[1]?.includes(INVOCATION_SUBQUERY),
      "the session query must count the real invocation rows when the table is present"
    );
    assert.ok(
      queries[1]?.includes(BRANCH_ARTIFACT_JOIN),
      "the branches view must be counted from the branch-kind artifact join, not from every artifact link"
    );
    assert.ok(
      queries[1]?.includes(OWNER_IDENTITY_EXPRESSION),
      "the owner view must be counted from BOTH identity columns, so a partial blanking is a loss"
    );
  });

  test("reports zero invocations against a store predating the table", async () => {
    const { db, queries } = fakeDb((sql) =>
      sql.includes(SQLITE_MASTER_PROBE)
        ? [{ name: BRANCH_LINK_TABLE }, { name: ARTIFACT_TABLE }]
        : [
            {
              id: "s1",
              dataRevision: 61n,
              invocationCount: 0n,
              branchCount: 4n,
              ownerCount: 1n,
              analyticsCount: 2n,
            },
          ]
    );

    const states = await collectSessionStates(db);

    assert.deepEqual(states, [
      {
        id: "s1",
        dataRevision: 61,
        projections: { sessions: 0, branches: 4, owner: 1, aggregate: 2 },
        ownerIdentity: { userId: null, organizationId: null },
      },
    ]);
    assert.ok(
      queries[1]?.includes(ZERO_INVOCATION_FALLBACK),
      "the session query must substitute a literal zero when the table is absent"
    );
    assert.ok(
      !queries[1]?.includes(INVOCATION_SUBQUERY),
      "the session query must not select from a table this store does not have"
    );
    assert.ok(
      queries[1]?.includes(BRANCH_ARTIFACT_JOIN),
      "an absent invocation table must not disable the views whose tables ARE present"
    );
  });

  test("ISS-9284: reports zero branch links against a store predating the link tables", async () => {
    const { db, queries } = fakeDb((sql) =>
      sql.includes(SQLITE_MASTER_PROBE)
        ? [{ name: INVOCATION_TABLE }]
        : [
            {
              id: "s1",
              dataRevision: 61n,
              invocationCount: 7n,
              branchCount: 0n,
              ownerCount: 2n,
              analyticsCount: 1n,
            },
          ]
    );

    const states = await collectSessionStates(db);

    assert.deepEqual(states, [
      {
        id: "s1",
        dataRevision: 61,
        projections: { sessions: 7, branches: 0, owner: 2, aggregate: 1 },
        ownerIdentity: { userId: null, organizationId: null },
      },
    ]);
    assert.ok(
      queries[1]?.includes(ZERO_BRANCH_FALLBACK),
      "the session query must substitute a literal zero when the link tables are absent"
    );
    assert.ok(
      !queries[1]?.includes(BRANCH_ARTIFACT_JOIN),
      "the session query must not join tables this store does not have"
    );
  });

  test("ISS-9284: ONE of the two branch tables present is still a zero, not a join", async () => {
    const { db, queries } = fakeDb((sql) =>
      sql.includes(SQLITE_MASTER_PROBE)
        ? [{ name: INVOCATION_TABLE }, { name: BRANCH_LINK_TABLE }]
        : [
            {
              id: "s1",
              dataRevision: 61n,
              invocationCount: 7n,
              branchCount: 0n,
              ownerCount: 2n,
              analyticsCount: 1n,
            },
          ]
    );

    const states = await collectSessionStates(db);

    assert.deepEqual(states, [
      {
        id: "s1",
        dataRevision: 61,
        projections: { sessions: 7, branches: 0, owner: 2, aggregate: 1 },
        ownerIdentity: { userId: null, organizationId: null },
      },
    ]);
    assert.ok(
      queries[1]?.includes(ZERO_BRANCH_FALLBACK),
      "a half-present join must fall back to zero, not emit the join"
    );
    assert.ok(
      !queries[1]?.includes(BRANCH_ARTIFACT_JOIN),
      "the session query must not join `artifacts` when this store has no such table"
    );
  });

  test("probes before selecting, and reports an empty store as empty", async () => {
    const { db, queries } = fakeDb(() => []);

    assert.deepEqual(await collectSessionStates(db), []);
    assert.equal(
      queries.length,
      2,
      "one probe for every projection table, then one select"
    );
    assert.ok(queries[0]?.includes(SQLITE_MASTER_PROBE));
  });
});

describe("REHEARSAL_NOW_ISO", () => {
  test("is a canonical UTC instant", () => {
    assert.equal(new Date(REHEARSAL_NOW_ISO).toISOString(), REHEARSAL_NOW_ISO);
    assert.ok(REHEARSAL_NOW_ISO.endsWith("Z"));
  });
});

function makeStoreDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "iss5466-rehearsal-store-"));
  tempDirs.push(dir);
  return dir;
}

async function fixtureState(db: SqliteAgentDatabase, sessionId: string) {
  const state = (await collectSessionStates(db)).find(
    (s) => s.id === sessionId
  );
  if (!state) {
    throw new Error(`fixture ${sessionId} is absent from the store`);
  }
  return state;
}

describe("injectMissingSourceFixture", () => {
  test("a reused --out store comes back to the same zero-derived pre-state", async () => {
    const db = await openTestDb(makeStoreDir());
    try {
      await db.whenBootMaintenanceSettled();
      const sessionId = await injectMissingSourceFixture(db);
      await insertInvocations(db.prisma, [
        {
          id: `${sessionId}-derived-by-boot-maintenance`,
          sessionId,
          componentKind: AgentComponentInvocationKind.Tool,
          componentKey: "Read",
          anchorKind: AgentComponentInvocationAnchorKind.Session,
          anchorValue: sessionId,
        },
      ]);
      await db.prisma.write((client) =>
        client.$executeRawUnsafe(
          "INSERT INTO session_analytics (session_id) VALUES ($1)",
          sessionId
        )
      );
      const seeded = await fixtureState(db, sessionId);
      assert.deepEqual(
        {
          invocationCount: seeded.projections.sessions,
          analyticsCount: seeded.projections.aggregate,
        },
        { invocationCount: 1, analyticsCount: 1 },
        "the derived rows must actually land, or the assertion below is vacuous"
      );

      await injectMissingSourceFixture(db);

      const retried = await fixtureState(db, sessionId);
      assert.equal(retried.projections.sessions, 0);
      assert.equal(retried.projections.aggregate, 0);
    } finally {
      await db.close();
    }
  });

  test("writes the canonical value on both persisted status axes", async () => {
    const db = await openTestDb(makeStoreDir());
    try {
      await db.whenBootMaintenanceSettled();
      const sessionId = await injectMissingSourceFixture(db);

      const rows = await db.prisma.client.$queryRawUnsafe<
        Array<{ session_status: string; agent_status: string }>
      >(
        `SELECT s.status AS session_status, a.status AS agent_status
           FROM sessions s JOIN agents a ON a.session_id = s.id
          WHERE s.id = $1`,
        sessionId
      );

      assert.deepEqual(rows, [
        {
          session_status: SESSION_STATUS.INACTIVE,
          agent_status: DESKTOP_AGENT_STATUS.COMPLETED,
        },
      ]);
    } finally {
      await db.close();
    }
  });
});

describe("ISS-9284 REHEARSAL_UNOWNED_SESSION_PREDICATE", () => {
  test("still equals the canonical UNOWNED_SESSION_PREDICATE it copies", () => {
    assert.equal(
      REHEARSAL_UNOWNED_SESSION_PREDICATE,
      UNOWNED_SESSION_PREDICATE
    );
  });

  test("is the predicate the claim's UPDATE actually uses", () => {
    assert.equal(
      REHEARSAL_UNOWNED_SESSION_PREDICATE,
      "user_id IS NULL AND organization_id IS NULL"
    );
  });
});

describe("ISS-9284 claimRehearsalOwnerIdentity", () => {
  test("takes an unowned store's Owner projection from empty to populated", async () => {
    const db = await openTestDb(makeStoreDir());
    try {
      await db.whenBootMaintenanceSettled();
      const sessionId = await injectMissingSourceFixture(db);
      const before = await fixtureState(db, sessionId);
      assert.equal(
        before.projections.owner,
        0,
        "the pre-claim store must be unowned, or the assertion below is vacuous"
      );

      const claimed = await claimRehearsalOwnerIdentity(db);

      assert.ok(claimed >= 1, "the claim must reach at least one session");
      const claimedState = await fixtureState(db, sessionId);
      assert.equal(
        claimedState.projections.owner,
        2,
        "both identity columns must be stamped — a one-column claim would make a partial blanking undetectable"
      );
    } finally {
      await db.close();
    }
  });

  test("is idempotent: a second claim matches nothing and changes nothing", async () => {
    const db = await openTestDb(makeStoreDir());
    try {
      await db.whenBootMaintenanceSettled();
      const sessionId = await injectMissingSourceFixture(db);
      await claimRehearsalOwnerIdentity(db);

      const second = await claimRehearsalOwnerIdentity(db);

      assert.equal(
        second,
        0,
        "an already-owned session must not be re-claimed"
      );
      assert.equal((await fixtureState(db, sessionId)).projections.owner, 2);
    } finally {
      await db.close();
    }
  });
});

describe("ISS-9284 collectSessionStates — Branches method qualification", () => {
  const WORKSPACE_METHOD = "git_checkout";
  const WRITE_METHOD = "git_commit";

  async function seedBranchLink(
    db: SqliteAgentDatabase,
    sessionId: string,
    method: string
  ): Promise<void> {
    await db.prisma.write(async (client) => {
      await client.$executeRawUnsafe(
        `INSERT OR IGNORE INTO artifacts (id, identity_key, kind, branch_name, created_at, last_seen_at)
           VALUES ('art-branch', 'art-branch-key', 'branch', 'feat/x', $1, $1)`,
        REHEARSAL_NOW_ISO
      );
      await client.$executeRawUnsafe(
        `INSERT INTO session_artifact_links
           (id, session_id, artifact_id, relation, method, evidence, extractor_version, observed_at, created_at)
           VALUES ($1, $2, 'art-branch', $3, $4, 'test', 1, $5, $5)`,
        `sal-${method}`,
        sessionId,
        method === WRITE_METHOD ? "created" : "workspace",
        method,
        REHEARSAL_NOW_ISO
      );
    });
  }

  test("counts a Wrote link and NOT a workspace link to the same branch", async () => {
    const db = await openTestDb(makeStoreDir());
    try {
      await db.whenBootMaintenanceSettled();
      const sessionId = await injectMissingSourceFixture(db);
      await seedBranchLink(db, sessionId, WRITE_METHOD);
      assert.equal(
        (await fixtureState(db, sessionId)).projections.branches,
        1,
        "a write-evidence link must be counted, or the assertion below is vacuous"
      );

      await db.prisma.write((client) =>
        client.$executeRawUnsafe(
          "DELETE FROM session_artifact_links WHERE session_id = $1",
          sessionId
        )
      );
      await seedBranchLink(db, sessionId, WORKSPACE_METHOD);

      assert.equal(
        (await fixtureState(db, sessionId)).projections.branches,
        0,
        "substituting a workspace link for a Wrote one must MOVE the count — the Branches surface just lost this session"
      );
    } finally {
      await db.close();
    }
  });
});

describe("ISS-9284 collectSessionStates — owner identity pair", () => {
  test("snapshots the claimed pair, not only how many columns are non-null", async () => {
    const db = await openTestDb(makeStoreDir());
    try {
      await db.whenBootMaintenanceSettled();
      const sessionId = await injectMissingSourceFixture(db);
      await claimRehearsalOwnerIdentity(db);
      const claimed = await fixtureState(db, sessionId);
      assert.equal(claimed.projections.owner, 2);
      assert.ok(
        claimed.ownerIdentity.userId && claimed.ownerIdentity.organizationId,
        "both identity values must reach the manifest"
      );

      await db.prisma.write((client) =>
        client.$executeRawUnsafe(
          "UPDATE sessions SET user_id = 'someone-else', organization_id = 'other-org' WHERE id = $1",
          sessionId
        )
      );

      const reattributed = await fixtureState(db, sessionId);
      assert.equal(
        reattributed.projections.owner,
        2,
        "the count must be blind to this — it is the pair that has to see it"
      );
      assert.deepEqual(reattributed.ownerIdentity, {
        userId: "someone-else",
        organizationId: "other-org",
      });
      assert.notDeepEqual(reattributed.ownerIdentity, claimed.ownerIdentity);
    } finally {
      await db.close();
    }
  });

  test("reports an unowned session's pair as nulls, not as absent", async () => {
    const db = await openTestDb(makeStoreDir());
    try {
      await db.whenBootMaintenanceSettled();
      const sessionId = await injectMissingSourceFixture(db);

      assert.deepEqual((await fixtureState(db, sessionId)).ownerIdentity, {
        userId: null,
        organizationId: null,
      });
    } finally {
      await db.close();
    }
  });
});

describe("ISS-9284 assertOwnerIdentityClaimed", () => {
  test("accepts a store where at least one session carries an owner", () => {
    assert.doesNotThrow(() =>
      assertOwnerIdentityClaimed([
        {
          id: "owned",
          dataRevision: 100,
          projections: { sessions: 3, branches: 1, owner: 2, aggregate: 1 },
          ownerIdentity: { userId: "u1", organizationId: "o1" },
        },
        {
          id: "unowned",
          dataRevision: 100,
          projections: { sessions: 3, branches: 1, owner: 0, aggregate: 1 },
          ownerIdentity: { userId: null, organizationId: null },
        },
      ])
    );
  });

  test("gates on the resulting population, not on what THIS run stamped", () => {
    assert.doesNotThrow(() =>
      assertOwnerIdentityClaimed([
        {
          id: "already-owned",
          dataRevision: 100,
          projections: { sessions: 3, branches: 1, owner: 2, aggregate: 1 },
          ownerIdentity: { userId: "u1", organizationId: "o1" },
        },
      ])
    );
  });

  test("fires when NO session carries an owner, naming the predicate", () => {
    assert.throws(
      () =>
        assertOwnerIdentityClaimed([
          {
            id: "unowned",
            dataRevision: 100,
            projections: { sessions: 3, branches: 1, owner: 0, aggregate: 1 },
            ownerIdentity: { userId: null, organizationId: null },
          },
        ]),
      RE_UNOWNED_PREDICATE
    );
  });
});
