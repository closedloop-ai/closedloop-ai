import assert from "node:assert/strict";
import { test } from "vitest";
import { toCanonicalIso } from "../src/main/database/db-helpers.js";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import { sweepExpiredSessions } from "../src/main/database/session-maintenance.js";
import { isCanonicalUtcTimestamp } from "../src/main/database/session-timestamp-form.js";
import { normalizeStoredTimestampFormats } from "../src/main/database/timestamp-format-maintenance.js";
import { healSessionLastActivityAtFloor } from "../src/main/database/token-cost-maintenance.js";
import { recomputeSessionLastActivityAt } from "../src/main/database/write-core.js";
import { openTestPrisma, type RawDb } from "./prisma-test-utils.js";

const SEED_SESSION_SQL =
  "INSERT INTO sessions (id, status, updated_at, last_activity_at, started_at, data_revision) VALUES ($1, 'active', '2026-06-22T09:00:00.000Z', $2, $2, 1)";

const SEED_EVENT_SQL =
  "INSERT INTO events (id, session_id, event_type, created_at) VALUES ($1, $2, 'tool_use', $3)";

const HEAL_NOW = "2026-06-23T00:00:00.000Z";

async function seedSession(
  store: RawDb,
  id: string,
  startedAt: string,
  eventCreatedAts: readonly string[]
): Promise<void> {
  await store.query(SEED_SESSION_SQL, [id, startedAt]);
  for (const [index, createdAt] of eventCreatedAts.entries()) {
    await store.query(SEED_EVENT_SQL, [`${id}-${index}`, id, createdAt]);
  }
}

function recompute(prisma: DesktopPrisma, id: string): Promise<void> {
  return prisma.write((client) =>
    client.$transaction((tx) => recomputeSessionLastActivityAt(tx, id))
  );
}

async function readLastActivityAt(
  prisma: DesktopPrisma,
  id: string
): Promise<string> {
  const rows = await prisma.client.$queryRawUnsafe<
    { last_activity_at: string }[]
  >("SELECT last_activity_at FROM sessions WHERE id = $1", id);
  return rows[0].last_activity_at;
}

test("ISS-5497: mixed-precision events fold to the LATER instant, not the higher bytes", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(store, "mixed-precision", "2026-06-22T08:00:00.000Z", [
      "2026-06-22T10:00:00.500Z",
      "2026-06-22T10:00:00Z",
    ]);

    await recompute(prisma, "mixed-precision");

    assert.equal(
      await readLastActivityAt(prisma, "mixed-precision"),
      "2026-06-22T10:00:00.500Z",
      "the half-second-later event is the real last activity"
    );
  } finally {
    await close();
  }
});

test("ISS-5497: an offset-form event wins when it is the later instant, and lands as UTC", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(store, "offset-form", "2026-06-22T08:00:00.000Z", [
      "2026-06-22T10:00:00.000Z",
      "2026-06-22T09:30:00-05:00",
    ]);

    await recompute(prisma, "offset-form");

    assert.equal(
      await readLastActivityAt(prisma, "offset-form"),
      "2026-06-22T14:30:00.000Z",
      "the offset is applied, so the same instant is stored in canonical UTC"
    );
  } finally {
    await close();
  }
});

test("ISS-5497: the written value is canonical however non-canonical the events are", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(store, "all-non-canonical", "2026-06-22T08:00:00.000Z", [
      "2026-06-22T10:00:00Z",
      "2026-06-22T09:00:00+02:00",
      "2026-06-22",
    ]);

    await recompute(prisma, "all-non-canonical");
    const first = await readLastActivityAt(prisma, "all-non-canonical");
    assert.equal(isCanonicalUtcTimestamp(first), true);
    assert.equal(first, "2026-06-22T10:00:00.000Z");

    await recompute(prisma, "all-non-canonical");
    assert.equal(await readLastActivityAt(prisma, "all-non-canonical"), first);
  } finally {
    await close();
  }
});

test("ISS-5497: the started_at floor still clamps, and is itself canonicalized", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(store, "resumed", "2026-06-22T08:00:00-05:00", [
      "2026-06-22T11:00:00.000Z",
      "2026-06-22T10:00:00.000Z",
    ]);
    await seedSession(store, "event-less", "2026-06-22T08:00:00-05:00", []);

    await recompute(prisma, "resumed");
    await recompute(prisma, "event-less");

    assert.equal(
      await readLastActivityAt(prisma, "resumed"),
      "2026-06-22T13:00:00.000Z"
    );
    assert.equal(
      await readLastActivityAt(prisma, "event-less"),
      "2026-06-22T13:00:00.000Z"
    );
  } finally {
    await close();
  }
});

test("ISS-5497: events SQLite cannot parse keep their text, never fall to the epoch", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await store.query(
      "INSERT INTO sessions (id, status, updated_at, last_activity_at, started_at, data_revision) VALUES ('sqlite-unparseable', 'active', '2026-06-22T09:00:00.000Z', '1970-01-01T00:00:00.000Z', '', 1)"
    );
    await store.query(SEED_EVENT_SQL, [
      "sqlite-unparseable-0",
      "sqlite-unparseable",
      "2026-06-22T10:00:00.000+0530",
    ]);
    await store.query(SEED_EVENT_SQL, [
      "sqlite-unparseable-1",
      "sqlite-unparseable",
      "2026-06-22T09:00:00.000+0530",
    ]);

    await recompute(prisma, "sqlite-unparseable");

    assert.equal(
      await readLastActivityAt(prisma, "sqlite-unparseable"),
      "2026-06-22T10:00:00.000+0530",
      "the byte-wise winner still wins, so the row is never rewound into purge range"
    );
  } finally {
    await close();
  }
});

test("ISS-5497: an unparseable event is never dropped from the fold", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(store, "partly-parseable", "2026-06-22T08:00:00.000Z", [
      "2026-06-22T23:00:00.000+0530",
      "2026-06-22T10:00:00Z",
    ]);

    await recompute(prisma, "partly-parseable");

    assert.equal(
      await readLastActivityAt(prisma, "partly-parseable"),
      "2026-06-22T23:00:00.000+0530",
      "the unparseable event still competes, exactly as it does on main"
    );
  } finally {
    await close();
  }
});

test("ISS-5497: a session that cannot fully canonicalize matches main exactly", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(store, "mixed-modes", "2026-06-22T08:00:00.000Z", [
      "2026-06-22T23:00:00+05:00",
      "2026-06-22T21:00:00.000+0530",
    ]);

    await recompute(prisma, "mixed-modes");

    assert.equal(
      await readLastActivityAt(prisma, "mixed-modes"),
      "2026-06-22T23:00:00+05:00",
      "legacy mode returns main's byte-wise winner, never an earlier instant"
    );
  } finally {
    await close();
  }
});

test("ISS-5497: an out-of-range date rolls over, as toCanonicalIso rolls it", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(store, "out-of-range", "2026-06-21T08:00:00.000Z", [
      "2026-06-31T10:00:00Z",
    ]);

    await recompute(prisma, "out-of-range");

    const stored = await readLastActivityAt(prisma, "out-of-range");
    assert.equal(
      stored,
      toCanonicalIso("2026-06-31T10:00:00Z"),
      "the invalid date rolls to July 1, never re-emitted verbatim"
    );
    assert.equal(stored, "2026-07-01T10:00:00.000Z");
  } finally {
    await close();
  }
});

test("ISS-5497: a zone-less event is read as UTC, matching the ISS-5496 heal", async () => {
  const originalTz = process.env.TZ;
  process.env.TZ = "America/Chicago";
  try {
    assert.equal(
      new Date(Date.parse("2026-06-22T23:00:00")).toISOString(),
      "2026-06-23T04:00:00.000Z",
      "the harness zone must actually shift a zone-less parse"
    );
    const { db: store, prisma, close } = await openTestPrisma();
    try {
      await seedSession(store, "zone-less", "2026-06-22T08:00:00.000Z", [
        "2026-06-22T23:00:00",
      ]);

      await recompute(prisma, "zone-less");

      const stored = await readLastActivityAt(prisma, "zone-less");
      assert.equal(isCanonicalUtcTimestamp(stored), true);
      assert.equal(
        stored,
        "2026-06-22T23:00:00.000Z",
        "the digits are read at face value, not shifted by the operator's offset"
      );
      assert.equal(
        stored,
        toCanonicalIso("2026-06-22T23:00:00Z"),
        "which is exactly what canonicalizeStoredTimestamp (the heal) produces"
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

test("ISS-5497: a T24: hour falls to legacy mode, never a canonical-shaped 24:xx", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(store, "hour-24-30", "2026-06-22T08:00:00.000Z", [
      "2026-06-22T24:30:00Z",
      "2026-06-22T23:00:00.000Z",
    ]);
    await seedSession(store, "hour-24-00", "2026-06-22T08:00:00.000Z", [
      "2026-06-22T24:00:00Z",
    ]);

    await recompute(prisma, "hour-24-30");
    await recompute(prisma, "hour-24-00");

    assert.equal(
      await readLastActivityAt(prisma, "hour-24-30"),
      "2026-06-22T24:30:00Z",
      "legacy mode returns main's byte-wise winner over the raw text, in its raw spelling — not the canonical-shaped 24:30 the fold would emit"
    );
    assert.equal(
      await readLastActivityAt(prisma, "hour-24-00"),
      "2026-06-22T24:00:00Z",
      "the stored text is kept verbatim, never re-emitted in canonical shape"
    );
    for (const id of ["hour-24-30", "hour-24-00"]) {
      const stored = await readLastActivityAt(prisma, id);
      assert.ok(
        !(isCanonicalUtcTimestamp(stored) && stored.includes("T24:")),
        `${id} stored a canonical-shaped 24:xx value: ${stored}`
      );
    }
  } finally {
    await close();
  }
});

test("ISS-5497: the SQLite space form is left alone, as the heal leaves it", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(store, "space-form", "2026-06-21T08:00:00.000Z", [
      "2026-06-22 23:00:00",
    ]);

    await recompute(prisma, "space-form");

    assert.equal(
      await readLastActivityAt(prisma, "space-form"),
      "2026-06-22 23:00:00"
    );
  } finally {
    await close();
  }
});

test("ISS-5497: recompute output is a fixed point of the FEA-3743 heal", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    const shapes = [
      "2026-06-22T10:00:00Z",
      "2026-06-22T09:30:00-05:00",
      "2026-06-22T23:00:00",
      "2026-06-22 22:00:00",
      "2026-06-22",
    ];
    for (const [index, created] of shapes.entries()) {
      await seedSession(
        store,
        `fixed-point-${index}`,
        "2026-06-21T08:00:00.000Z",
        [created]
      );
      await recompute(prisma, `fixed-point-${index}`);
    }

    const settled = await Promise.all(
      shapes.map((_, index) =>
        readLastActivityAt(prisma, `fixed-point-${index}`)
      )
    );

    await normalizeStoredTimestampFormats(
      prisma,
      () => undefined,
      () => HEAL_NOW
    );

    for (const [index, created] of shapes.entries()) {
      const id = `fixed-point-${index}`;
      assert.equal(
        await readLastActivityAt(prisma, id),
        settled[index],
        `the heal rewrote the recompute's output for ${created}`
      );

      await recompute(prisma, id);
      assert.equal(await readLastActivityAt(prisma, id), settled[index]);
    }
  } finally {
    await close();
  }
});

test("ISS-5497 KNOWN RESIDUAL: the basic-format offset still alternates with the heal", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(store, "residual", "2026-06-21T08:00:00.000Z", [
      "2026-06-22T23:00:00.000+0530",
    ]);

    await recompute(prisma, "residual");
    assert.equal(
      await readLastActivityAt(prisma, "residual"),
      "2026-06-22T23:00:00.000+0530",
      "legacy mode writes the raw text, as it always has"
    );

    await normalizeStoredTimestampFormats(
      prisma,
      () => undefined,
      () => HEAL_NOW
    );
    const healed = await readLastActivityAt(prisma, "residual");
    assert.equal(healed, toCanonicalIso("2026-06-22T23:00:00.000+0530"));

    await recompute(prisma, "residual");
    assert.equal(
      await readLastActivityAt(prisma, "residual"),
      "2026-06-22T23:00:00.000+0530",
      "the recompute writes the raw text back over the healed value"
    );
  } finally {
    await close();
  }
});

test("ISS-5497: an unparseable started_at is preserved, never rewritten to the epoch", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(store, "unparseable", "2026-13-01", []);

    await recompute(prisma, "unparseable");

    assert.equal(await readLastActivityAt(prisma, "unparseable"), "2026-13-01");
  } finally {
    await close();
  }
});

test("ISS-5497: the pre-sweep heal corrects the cursor before the retention purge", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await store.query(
      "INSERT INTO sessions (id, status, updated_at, last_activity_at, started_at, data_revision) VALUES ('purge-window', 'inactive', '2026-03-20T00:00:00.000Z', '2026-03-20T00:00:00.000Z', '2026-01-01T00:00:00.000Z', 1)"
    );
    await store.query(SEED_EVENT_SQL, [
      "purge-window-0",
      "purge-window",
      "2026-03-20T00:00:00Z",
    ]);
    await store.query(SEED_EVENT_SQL, [
      "purge-window-1",
      "purge-window",
      "2026-03-26T00:00:00.500Z",
    ]);

    const { healed, failedChunks } = await healSessionLastActivityAtFloor(
      prisma,
      HEAL_NOW,
      () => undefined
    );
    assert.equal(failedChunks, 0);
    assert.equal(healed, 1, "the disagreement is discovered without a rebuild");
    assert.equal(
      await readLastActivityAt(prisma, "purge-window"),
      "2026-03-26T00:00:00.500Z",
      "the cursor now names the genuinely-latest event"
    );

    const { purged } = await sweepExpiredSessions(prisma, HEAL_NOW, 90);
    assert.equal(
      purged,
      0,
      "the session survives the sweep it would have lost"
    );

    assert.deepEqual(
      await healSessionLastActivityAtFloor(prisma, HEAL_NOW, () => undefined),
      { healed: 0, failedChunks: 0 }
    );
  } finally {
    await close();
  }
});

test("ISS-5497: the pre-sweep heal leaves legacy-mode and already-correct rows alone", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    await seedSession(store, "legacy-mode", "2026-06-21T08:00:00.000Z", [
      "2026-06-22T23:00:00.000+0530",
    ]);
    await seedSession(store, "already-right", "2026-06-21T08:00:00.000Z", [
      "2026-06-22T10:00:00.000Z",
    ]);
    await recompute(prisma, "legacy-mode");
    await recompute(prisma, "already-right");
    const legacyBefore = await readLastActivityAt(prisma, "legacy-mode");
    const rightBefore = await readLastActivityAt(prisma, "already-right");

    const { healed, failedChunks } = await healSessionLastActivityAtFloor(
      prisma,
      HEAL_NOW,
      () => undefined
    );

    assert.deepEqual({ healed, failedChunks }, { healed: 0, failedChunks: 0 });
    assert.equal(await readLastActivityAt(prisma, "legacy-mode"), legacyBefore);
    assert.equal(
      await readLastActivityAt(prisma, "already-right"),
      rightBefore
    );
  } finally {
    await close();
  }
});
