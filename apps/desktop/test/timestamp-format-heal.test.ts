import assert from "node:assert/strict";
import { test } from "vitest";
import { isCanonicalUtcTimestamp } from "../src/main/database/session-timestamp-form.js";
import { normalizeStoredTimestampFormats } from "../src/main/database/timestamp-format-maintenance.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const HEAL_NOW = "2026-06-23T00:00:00.000Z";

const SEED_SESSION_SQL =
  "INSERT INTO sessions (id, status, updated_at, last_activity_at, started_at, data_revision) VALUES ($1, $2, $3, $4, $5, $6)";

type SessionTimestampRow = {
  started_at: string | null;
  last_activity_at: string | null;
};

test("ISS-5330: the heal rewrites a whole-second 'Z' value to millisecond precision", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await store.query(SEED_SESSION_SQL, [
      "whole-second",
      "active",
      "2026-06-22T09:00:00.000Z",
      "2026-06-22T10:00:00Z",
      "2026-06-22T08:00:00Z",
      1,
    ]);
    assert.equal(isCanonicalUtcTimestamp("2026-06-22T10:00:00Z"), false);

    const result = await normalizeStoredTimestampFormats(
      prisma,
      () => undefined,
      () => HEAL_NOW
    );

    assert.equal(result.rewritten, 2);
    assert.deepEqual(result.healedSessionIds, ["whole-second"]);
    const rows = await prisma.client.$queryRawUnsafe<SessionTimestampRow[]>(
      "SELECT started_at, last_activity_at FROM sessions WHERE id = 'whole-second'"
    );
    assert.equal(rows[0].started_at, "2026-06-22T08:00:00.000Z");
    assert.equal(rows[0].last_activity_at, "2026-06-22T10:00:00.000Z");
    assert.equal(isCanonicalUtcTimestamp(rows[0].last_activity_at), true);
  } finally {
    await close();
  }
});

test("ISS-5429: the heal rewrites a date-only value, the shape that used to be stranded forever", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await store.query(SEED_SESSION_SQL, [
      "date-only",
      "active",
      "2026-06-22T09:00:00.000Z",
      "2026-06-22",
      "2026-06-22T08:00:00.000Z",
      1,
    ]);
    assert.equal(isCanonicalUtcTimestamp("2026-06-22"), false);

    const result = await normalizeStoredTimestampFormats(
      prisma,
      () => undefined,
      () => HEAL_NOW
    );

    assert.equal(result.rewritten, 1);
    assert.deepEqual(result.healedSessionIds, ["date-only"]);
    const rows = await prisma.client.$queryRawUnsafe<SessionTimestampRow[]>(
      "SELECT started_at, last_activity_at FROM sessions WHERE id = 'date-only'"
    );
    assert.equal(
      rows[0].last_activity_at,
      "2026-06-22T00:00:00.000Z",
      "the date-only value becomes the same instant in canonical form"
    );
    assert.equal(isCanonicalUtcTimestamp(rows[0].last_activity_at), true);
  } finally {
    await close();
  }
});

test("ISS-5429: the widened discovery glob leaves non-instant text and the local-time space form untouched", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await store.query(SEED_SESSION_SQL, [
      "free-text",
      "active",
      "2026-06-22T09:00:00.000Z",
      "not-a-timestamp",
      "2026-06-22T08:00:00.000Z",
      1,
    ]);
    await store.query(SEED_SESSION_SQL, [
      "date-prefixed-junk",
      "active",
      "2026-06-22T09:00:00.000Z",
      "2026-06-22T99:99:99",
      "2026-06-22T08:00:00.000Z",
      1,
    ]);
    await store.query(SEED_SESSION_SQL, [
      "space-form",
      "active",
      "2026-06-22T09:00:00.000Z",
      "2026-06-22 10:00:00",
      "2026-06-22T08:00:00.000Z",
      1,
    ]);

    const result = await normalizeStoredTimestampFormats(
      prisma,
      () => undefined,
      () => HEAL_NOW
    );

    assert.equal(result.rewritten, 0);
    assert.deepEqual(result.healedSessionIds, []);
    const rows = await prisma.client.$queryRawUnsafe<SessionTimestampRow[]>(
      "SELECT last_activity_at FROM sessions ORDER BY id"
    );
    assert.equal(rows[0].last_activity_at, "2026-06-22T99:99:99");
    assert.equal(rows[1].last_activity_at, "not-a-timestamp");
    assert.equal(
      rows[2].last_activity_at,
      "2026-06-22 10:00:00",
      "the space form keeps its stored text rather than being shifted by the local offset"
    );
  } finally {
    await close();
  }
});

test("ISS-5496: a zone-less T value heals to UTC, not to the operator's local offset", async () => {
  const originalTz = process.env.TZ;
  process.env.TZ = "America/Chicago";
  try {
    assert.equal(
      new Date(Date.parse("2026-06-22T10:00:00")).toISOString(),
      "2026-06-22T15:00:00.000Z",
      "the harness zone must actually shift a zone-less parse"
    );
    const { db: store, prisma, close } = await openTestPrisma();
    try {
      await store.query(SEED_SESSION_SQL, [
        "zone-less-t",
        "active",
        "2026-06-22T09:00:00.000Z",
        "2026-06-22T10:00:00",
        "2026-06-22T08:00",
        1,
      ]);
      await store.query(SEED_SESSION_SQL, [
        "zone-less-t-millis",
        "active",
        "2026-06-22T09:00:00.000Z",
        "2026-06-22T11:00:00.123",
        "2026-06-22T08:00:00.000Z",
        1,
      ]);

      const result = await normalizeStoredTimestampFormats(
        prisma,
        () => undefined,
        () => HEAL_NOW
      );

      assert.equal(result.rewritten, 3);
      assert.deepEqual(result.healedSessionIds, [
        "zone-less-t",
        "zone-less-t-millis",
      ]);
      const rows = await prisma.client.$queryRawUnsafe<SessionTimestampRow[]>(
        "SELECT started_at, last_activity_at FROM sessions ORDER BY id"
      );
      assert.equal(
        rows[0].last_activity_at,
        "2026-06-22T10:00:00.000Z",
        "the stored wall-clock digits are read as UTC, not shifted to 15:00Z"
      );
      assert.equal(rows[0].started_at, "2026-06-22T08:00:00.000Z");
      assert.equal(isCanonicalUtcTimestamp(rows[0].last_activity_at), true);
      assert.equal(
        rows[1].last_activity_at,
        "2026-06-22T11:00:00.123Z",
        "a zone-less value already at millisecond precision heals to exactly its own digits plus the 'Z'"
      );
    } finally {
      await close();
    }
  } finally {
    if (originalTz === undefined) {
      Reflect.deleteProperty(process.env, "TZ");
    } else {
      process.env.TZ = originalTz;
    }
  }
});

test("ISS-5496: healing a zone-less T value is zone-independent", async () => {
  const originalTz = process.env.TZ;
  const healedPerZone: (string | null)[] = [];
  try {
    for (const zone of ["America/Chicago", "Asia/Tokyo"]) {
      process.env.TZ = zone;
      const { db: store, prisma, close } = await openTestPrisma();
      try {
        await store.query(SEED_SESSION_SQL, [
          "zone-less-t",
          "active",
          "2026-06-22T09:00:00.000Z",
          "2026-06-22T10:00:00",
          "2026-06-22T08:00:00.000Z",
          1,
        ]);
        await normalizeStoredTimestampFormats(
          prisma,
          () => undefined,
          () => HEAL_NOW
        );
        const rows = await prisma.client.$queryRawUnsafe<SessionTimestampRow[]>(
          "SELECT started_at, last_activity_at FROM sessions WHERE id = 'zone-less-t'"
        );
        healedPerZone.push(rows[0].last_activity_at);
      } finally {
        await close();
      }
    }
  } finally {
    if (originalTz === undefined) {
      Reflect.deleteProperty(process.env, "TZ");
    } else {
      process.env.TZ = originalTz;
    }
  }
  assert.deepEqual(healedPerZone, [
    "2026-06-22T10:00:00.000Z",
    "2026-06-22T10:00:00.000Z",
  ]);
});

test("ISS-5330: an already-canonical store stays a no-op, and an offset form still heals", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await store.query(SEED_SESSION_SQL, [
      "canonical",
      "active",
      "2026-06-22T09:00:00.000Z",
      "2026-06-22T10:00:00.000Z",
      "2026-06-22T08:00:00.000Z",
      1,
    ]);
    await store.query(SEED_SESSION_SQL, [
      "offset-form",
      "active",
      "2026-06-22T09:00:00.000Z",
      "2026-06-22T05:00:00-05:00",
      "2026-06-22T08:00:00.000Z",
      1,
    ]);

    const result = await normalizeStoredTimestampFormats(
      prisma,
      () => undefined,
      () => HEAL_NOW
    );

    assert.equal(result.rewritten, 1, "only the offset row is rewritten");
    assert.deepEqual(result.healedSessionIds, ["offset-form"]);
    const rows = await prisma.client.$queryRawUnsafe<SessionTimestampRow[]>(
      "SELECT started_at, last_activity_at FROM sessions ORDER BY id"
    );
    assert.equal(rows[0].last_activity_at, "2026-06-22T10:00:00.000Z");
    assert.equal(rows[1].last_activity_at, "2026-06-22T10:00:00.000Z");
  } finally {
    await close();
  }
});

const SEED_ARTIFACT_SQL = `INSERT INTO artifacts
  (id, identity_key, kind, branch_name, first_pushed_at, observed_at,
   created_at, last_seen_at)
  VALUES ($1, $2, 'branch', $3, $4, $4, $5, $5)`;

const SEED_PULL_REQUEST_SQL = `INSERT INTO pull_requests
  (id, session_id, pr_url, pr_number, repo_full_name, observed_at, created_at)
  VALUES ($1, $2, $3, $4, 'closedloop-ai/closedloop-ai', $5, $6)`;

const SEED_LINK_SQL = `INSERT INTO session_artifact_links
  (id, session_id, artifact_id, relation, method, evidence, is_primary, status,
   extractor_version, observed_at, created_at)
  VALUES ($1, $2, $3, 'created', 'git_push', '{}', 0, 'candidate', 1, $4, $5)`;

type LinkObservedAtRow = { id: string; observed_at: string };

test("ISS-5427: the heal canonicalizes artifact-link observed_at and re-queues its session for sync", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    const staleUpdatedAt = "2026-06-20T00:00:00.000Z";
    await store.query(SEED_SESSION_SQL, [
      "s-offset",
      "active",
      staleUpdatedAt,
      "2026-06-22T10:00:00.000Z",
      "2026-06-22T08:00:00.000Z",
      1,
    ]);
    await store.query(SEED_SESSION_SQL, [
      "s-canonical",
      "active",
      staleUpdatedAt,
      "2026-06-22T10:00:00.000Z",
      "2026-06-22T08:00:00.000Z",
      1,
    ]);
    await store.query(SEED_ARTIFACT_SQL, [
      "a1",
      "branch:feat/iss-5427",
      "feat/iss-5427",
      "2026-06-22T05:00:00-05:00",
      "2026-06-22T09:00:00.000Z",
    ]);
    await store.query(SEED_LINK_SQL, [
      "l-offset",
      "s-offset",
      "a1",
      "2026-06-22T05:00:00-05:00",
      "2026-06-22T09:00:00.000Z",
    ]);
    await store.query(SEED_LINK_SQL, [
      "l-canonical",
      "s-canonical",
      "a1",
      "2026-06-22T10:00:00.000Z",
      "2026-06-22T09:00:00.000Z",
    ]);
    await store.query(SEED_PULL_REQUEST_SQL, [
      "pr-1",
      "s-offset",
      "https://github.com/closedloop-ai/closedloop-ai/pull/5427",
      5427,
      "2026-06-22T05:00:00-05:00",
      "2026-06-22T09:00:00.000Z",
    ]);

    const result = await normalizeStoredTimestampFormats(
      prisma,
      () => undefined,
      () => HEAL_NOW
    );

    assert.equal(result.rewritten, 4);
    const links = await prisma.client.$queryRawUnsafe<LinkObservedAtRow[]>(
      "SELECT id, observed_at FROM session_artifact_links ORDER BY id"
    );
    assert.equal(links[0].observed_at, "2026-06-22T10:00:00.000Z");
    assert.equal(links[1].observed_at, "2026-06-22T10:00:00.000Z");
    assert.ok(isCanonicalUtcTimestamp(links[1].observed_at));

    const artifacts = await prisma.client.$queryRawUnsafe<
      { first_pushed_at: string; observed_at: string }[]
    >("SELECT first_pushed_at, observed_at FROM artifacts WHERE id = 'a1'");
    assert.equal(artifacts[0].first_pushed_at, "2026-06-22T10:00:00.000Z");
    assert.equal(artifacts[0].observed_at, "2026-06-22T10:00:00.000Z");

    const prs = await prisma.client.$queryRawUnsafe<{ observed_at: string }[]>(
      "SELECT observed_at FROM pull_requests WHERE id = 'pr-1'"
    );
    assert.equal(prs[0].observed_at, "2026-06-22T10:00:00.000Z");

    const sessions = await prisma.client.$queryRawUnsafe<
      { id: string; updated_at: string }[]
    >("SELECT id, updated_at FROM sessions ORDER BY id");
    assert.equal(sessions[0].updated_at, staleUpdatedAt, "s-canonical");
    assert.equal(sessions[1].updated_at, HEAL_NOW, "s-offset");
  } finally {
    await close();
  }
});

test("ISS-5427: an all-canonical artifact-link store is a pure no-op", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    const staleUpdatedAt = "2026-06-20T00:00:00.000Z";
    await store.query(SEED_SESSION_SQL, [
      "s-1",
      "active",
      staleUpdatedAt,
      "2026-06-22T10:00:00.000Z",
      "2026-06-22T08:00:00.000Z",
      1,
    ]);
    await store.query(SEED_ARTIFACT_SQL, [
      "a1",
      "branch:feat/iss-5427",
      "feat/iss-5427",
      "2026-06-22T10:00:00.000Z",
      "2026-06-22T09:00:00.000Z",
    ]);
    await store.query(SEED_LINK_SQL, [
      "l-1",
      "s-1",
      "a1",
      "2026-06-22T10:00:00.000Z",
      "2026-06-22T09:00:00.000Z",
    ]);

    const result = await normalizeStoredTimestampFormats(
      prisma,
      () => undefined,
      () => HEAL_NOW
    );

    assert.equal(result.rewritten, 0);
    const sessions = await prisma.client.$queryRawUnsafe<
      { updated_at: string }[]
    >("SELECT updated_at FROM sessions WHERE id = 's-1'");
    assert.equal(sessions[0].updated_at, staleUpdatedAt);
  } finally {
    await close();
  }
});

test("ISS-5427: an unparseable observed_at is left alone, never loops, and never re-queues its session", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    const staleUpdatedAt = "2026-06-20T00:00:00.000Z";
    await store.query(SEED_SESSION_SQL, [
      "s-junk",
      "active",
      staleUpdatedAt,
      "2026-06-22T10:00:00.000Z",
      "2026-06-22T08:00:00.000Z",
      1,
    ]);
    await store.query(SEED_ARTIFACT_SQL, [
      "a1",
      "branch:feat/iss-5427",
      "feat/iss-5427",
      null,
      "2026-06-22T09:00:00.000Z",
    ]);
    const junk = "2026-06-22Tnot-a-time";
    await store.query(SEED_LINK_SQL, [
      "l-junk",
      "s-junk",
      "a1",
      junk,
      "2026-06-22T09:00:00.000Z",
    ]);

    const result = await normalizeStoredTimestampFormats(
      prisma,
      () => undefined,
      () => HEAL_NOW
    );

    assert.equal(result.rewritten, 0);
    const links = await prisma.client.$queryRawUnsafe<LinkObservedAtRow[]>(
      "SELECT id, observed_at FROM session_artifact_links"
    );
    assert.equal(links[0].observed_at, junk);
    const sessions = await prisma.client.$queryRawUnsafe<
      { updated_at: string }[]
    >("SELECT updated_at FROM sessions WHERE id = 's-junk'");
    assert.equal(sessions[0].updated_at, staleUpdatedAt);
  } finally {
    await close();
  }
});
