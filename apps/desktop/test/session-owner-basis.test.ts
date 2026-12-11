import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SessionOwnerBasis } from "@repo/api/src/types/session-owner-basis";
import { afterEach, test } from "vitest";
import { createSqliteTokenUsageStore } from "../src/main/database/read-stores.js";
import {
  claimUnownedSessionIdentity,
  type SessionIdentity,
} from "../src/main/database/session-owner-identity.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { createSqliteImporter } from "../src/main/database/write-core.js";
import { persistCodexOtelBatch } from "../src/main/otel/codex-otel-writer.js";
import { makeSession } from "./normalized-session-test-utils.js";
import { type OpenTestPrisma, openTestPrisma } from "./prisma-test-utils.js";

const NOW = "2026-08-12T12:00:00.000Z";
const EARLIER = "2026-08-12T09:00:00.000Z";
const STARTED_AT = "2026-08-12T11:00:00.000Z";
const LATER = "2026-08-12T13:00:00.000Z";
const OLD_FILE_MTIME_MS = Date.parse("2026-08-11T00:00:00.000Z");

const SIGNED_IN: SessionIdentity = {
  userId: "u-marisol",
  organizationId: "org-closedloop",
};
const OTHER_ACCOUNT: SessionIdentity = {
  userId: "u-someone-else",
  organizationId: "org-x",
};

type DesktopDb = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

async function openPrisma(): Promise<OpenTestPrisma> {
  const h = await openTestPrisma();
  cleanups.push(() => h.close());
  return h;
}

async function openStore(
  getUserIdentity: () => SessionIdentity | null,
  seed?: (db: DesktopDb) => Promise<void>
): Promise<DesktopDb> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss14301-"));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  const dataDir = path.join(dir, "agent-dashboard.sqlite");
  if (seed) {
    const seeded = await openSqliteAgentDatabase({
      dataDir,
      detectBillingMode: () => "metered_api",
      now: () => NOW,
    });
    try {
      await seed(seeded);
    } finally {
      await seeded.close();
    }
  }
  const db = await openSqliteAgentDatabase({
    dataDir,
    detectBillingMode: () => "metered_api",
    getUserIdentity,
    now: () => NOW,
  });
  cleanups.push(() => db.close());
  return db;
}

function importSession(
  h: OpenTestPrisma,
  sessionId: string,
  getUserIdentity: () => SessionIdentity | null
) {
  return createSqliteImporter(h.prisma, createSqliteTokenUsageStore(h.prisma), {
    detectBillingMode: () => "metered_api",
    getUserIdentity,
    now: () => NOW,
    log: () => {},
  }).importSession(
    makeSession({
      sessionId,
      cwd: "/sandbox/project",
      startedAt: STARTED_AT,
      endedAt: STARTED_AT,
      fileModifiedAt: OLD_FILE_MTIME_MS,
    }),
    "claude"
  );
}

type BasisRunner = {
  $queryRawUnsafe: <T>(query: string, ...values: unknown[]) => Promise<T>;
};

async function readBasis(
  client: BasisRunner,
  sessionId: string
): Promise<string | null | undefined> {
  const rows = await client.$queryRawUnsafe<
    Array<{ owner_basis: string | null }>
  >("SELECT owner_basis FROM sessions WHERE id = $1", sessionId);
  return rows[0]?.owner_basis;
}

const SEED_SQL = `INSERT INTO sessions (id, name, status, cwd, started_at, updated_at, harness, user_id, organization_id)
  VALUES ($1, $1, 'inactive', '/sandbox/project', $2, $3, 'claude', $4, $5)`;

function seedRow(
  h: OpenTestPrisma,
  sessionId: string,
  startedAt: string,
  owner: SessionIdentity | null = null
): Promise<unknown> {
  return h.prisma.write((client) =>
    client.$executeRawUnsafe(
      SEED_SQL,
      sessionId,
      startedAt,
      NOW,
      owner?.userId ?? null,
      owner?.organizationId ?? null
    )
  );
}

function loadSynced(db: DesktopDb, sessionId: string) {
  return db.syncSource.loadSyncedSessions([sessionId], {
    attributionByCwd: new Map(),
    repoFullNameByPath: new Map(),
  });
}

test("an import while signed in records signed_in_at_import, and a re-import never rewrites it", async () => {
  const h = await openPrisma();
  await importSession(h, "imported", () => SIGNED_IN);
  assert.equal(
    await readBasis(h.prisma.client, "imported"),
    SessionOwnerBasis.SignedInAtImport
  );

  await importSession(h, "imported", () => OTHER_ACCOUNT);
  assert.equal(
    await readBasis(h.prisma.client, "imported"),
    SessionOwnerBasis.SignedInAtImport
  );
});

test("an import with nobody signed in records no basis", async () => {
  const h = await openPrisma();
  await importSession(h, "guest-import", () => null);
  assert.equal(await readBasis(h.prisma.client, "guest-import"), null);
});

test("the live hook records signed_in_at_import on the session it creates", async () => {
  const db = await openStore(() => SIGNED_IN);
  await db.processEvent(
    "SessionStart",
    { session_id: "live-session", cwd: "/workspace/project" },
    "claude"
  );
  assert.equal(
    await readBasis(db.prisma.client, "live-session"),
    SessionOwnerBasis.SignedInAtImport
  );
});

test("the Codex OTel writer records signed_in_at_import on the session it creates", async () => {
  const h = await openPrisma();
  await persistCodexOtelBatch({
    prisma: h.prisma,
    now: NOW,
    getUserIdentity: () => SIGNED_IN,
    batch: {
      spans: [],
      tokenUsage: [
        {
          sessionId: "codex-otel-session",
          observedAt: STARTED_AT,
          model: "gpt-5-codex",
          inputTokens: 10,
          outputTokens: 5,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        },
      ],
    },
  });
  assert.equal(
    await readBasis(h.prisma.client, "codex-otel-session"),
    SessionOwnerBasis.SignedInAtImport
  );
});

test("opening the store claims an unowned row as sole_account_claim and leaves a pre-existing owned row unknown", async () => {
  const db = await openStore(
    () => SIGNED_IN,
    async (seeded) => {
      await seeded.run(SEED_SQL, "unowned", STARTED_AT, NOW, null, null);
      await seeded.run(
        SEED_SQL,
        "owned-before-basis",
        STARTED_AT,
        NOW,
        SIGNED_IN.userId,
        SIGNED_IN.organizationId
      );
    }
  );
  assert.equal(
    (await db.sessions.getById("unowned"))?.userId,
    SIGNED_IN.userId
  );
  assert.equal(
    await readBasis(db.prisma.client, "unowned"),
    SessionOwnerBasis.SoleAccountClaim
  );
  assert.equal(await readBasis(db.prisma.client, "owned-before-basis"), null);
});

test("an identity arriving after open claims through claimSessionOwnerIdentity as sole_account_claim", async () => {
  const db = await openStore(
    () => null,
    (seeded) => seeded.run(SEED_SQL, "late", STARTED_AT, NOW, null, null)
  );
  assert.equal(await readBasis(db.prisma.client, "late"), null);
  await db.claimSessionOwnerIdentity(SIGNED_IN);
  assert.equal(
    await readBasis(db.prisma.client, "late"),
    SessionOwnerBasis.SoleAccountClaim
  );
});

test("the guest-window claim records guest_window_claim and leaves the other account's row unknown", async () => {
  const h = await openPrisma();
  await seedRow(h, "user-one-work", EARLIER, OTHER_ACCOUNT);
  await seedRow(h, "guest-before", EARLIER);
  await seedRow(h, "guest-after", LATER);

  const result = await claimUnownedSessionIdentity(h.prisma, SIGNED_IN);
  assert.equal(result.claimed, 1);
  assert.equal(
    await readBasis(h.prisma.client, "guest-after"),
    SessionOwnerBasis.GuestWindowClaim
  );
  assert.equal(await readBasis(h.prisma.client, "guest-before"), null);
  assert.equal(await readBasis(h.prisma.client, "user-one-work"), null);
});

test("the sync projection carries a recorded basis", async () => {
  const db = await openStore(() => SIGNED_IN);
  await db.processEvent(
    "SessionStart",
    { session_id: "synced-owned", cwd: "/workspace/project" },
    "claude"
  );
  const [synced] = await loadSynced(db, "synced-owned");
  assert.equal(synced?.ownerBasis, SessionOwnerBasis.SignedInAtImport);
});

test("the sync projection omits the key for no basis and for a value this build does not know", async () => {
  const db = await openStore(
    () => null,
    async (seeded) => {
      await seeded.run(SEED_SQL, "no-basis", STARTED_AT, NOW, null, null);
      await seeded.run(SEED_SQL, "bad-basis", STARTED_AT, NOW, null, null);
      await seeded.run(
        "UPDATE sessions SET owner_basis = $1 WHERE id = $2",
        "basis_from_a_newer_build",
        "bad-basis"
      );
    }
  );
  for (const id of ["no-basis", "bad-basis"]) {
    const [synced] = await loadSynced(db, id);
    assert.ok(synced, `${id} hydrates`);
    assert.equal(Object.hasOwn(synced, "ownerBasis"), false);
  }
});
