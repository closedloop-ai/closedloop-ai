/**
 * @file packs-timestamp-instant-order.test.ts
 * @description ISS-11317: the packs/ batch of the `no-lexical-timestamp-aggregate`
 * burn-down. Each read below took a single-operand `MIN`/`MAX` — or a row-picking
 * `ORDER BY … LIMIT` — over a TEXT timestamp column, so the comparison was BYTE-WISE
 * and byte order is time order only at a FIXED WIDTH.
 *
 * Every fixture here is a pair whose LEXICAL and TEMPORAL order DISAGREE, which is the
 * only kind of fixture that can fail on the unfixed code: a whole-second
 * `…T10:00:00Z` sorts ABOVE `…T10:00:00.500Z` (`Z` 0x5A after `.` 0x2E) while being
 * the EARLIER instant. So `MAX` returned the earlier row, `MIN` the later one, and a
 * `DESC` page led with the wrong event.
 *
 * None of these columns is in the FEA-3743 heal's `HEALED_COLUMNS`
 * (timestamp-format-maintenance.ts), so an installed store keeps whatever spelling any
 * release wrote — which is why a `lexical-timestamp-ok:` marker on writer-width
 * grounds was NOT available for them even though every live writer in the tree is a
 * bare `new Date().toISOString()`.
 *
 * The dissent case is pinned too: a value `canonicalizeHealableTimestampSql` declines
 * (hour 24) drops the whole window back to the RAW column through
 * `allOrNothingCanonicalSortSql`, which is exactly the byte answer that shipped. That
 * fallback is the reason this change cannot regress anything.
 */
import assert from "node:assert/strict";
import { test } from "vitest";
import {
  listSkillInvocations,
  listSkills,
} from "../src/main/packs/pack-store.js";
import { openTestPrisma, type RawDb } from "./prisma-test-utils.js";

const WHOLE_SECOND = "2026-06-22T10:00:00Z";
const SUB_SECOND = "2026-06-22T10:00:00.500Z";

const WHOLE_SECOND_CANONICAL = "2026-06-22T10:00:00.000Z";
const SUB_SECOND_CANONICAL = "2026-06-22T10:00:00.500Z";

const RANGE_INVALID = "2026-06-22T24:30:00Z";

const PACK_ID = "iss11317/pack";
const INSTALL_PATH = "/iss11317/install-path";
const SKILL_NAME = "iss11317-skill";
const SESSION_A = "iss11317-session-a";

test("ISS-11317: the fixture pair's lexical and temporal order disagree", () => {
  assert.ok(
    WHOLE_SECOND > SUB_SECOND,
    "whole-second text must sort ABOVE the sub-second text"
  );
  assert.ok(
    Date.parse(WHOLE_SECOND) < Date.parse(SUB_SECOND),
    "whole-second instant must be EARLIER than the sub-second instant"
  );
});

async function seedSession(db: RawDb, id: string): Promise<void> {
  await db.query(
    `INSERT INTO sessions (id, name, status, started_at, updated_at, harness)
     VALUES ($1, $1, 'inactive', $2, $2, 'claude')`,
    [id, WHOLE_SECOND_CANONICAL]
  );
}

async function seedPromptEvent(
  db: RawDb,
  id: string,
  sessionId: string,
  createdAt: string
): Promise<void> {
  await db.query(
    `INSERT INTO events (id, session_id, event_type, data, created_at)
     VALUES ($1, $2, 'UserPromptSubmit', $3, $4)`,
    [
      id,
      sessionId,
      JSON.stringify({ prompt: `/${SKILL_NAME} ${INSTALL_PATH}` }),
      createdAt,
    ]
  );
}

async function seedInstall(
  db: RawDb,
  detectedAt: string,
  lastSeenAt: string
): Promise<void> {
  await db.query(
    `INSERT INTO agent_packs
       (pack_id, harness, install_path, install_kind, detected_at, last_seen_at)
     VALUES ($1, 'claude', $2, 'plugin', $3, $4)`,
    [PACK_ID, INSTALL_PATH, detectedAt, lastSeenAt]
  );
  await db.query(
    `INSERT INTO skills (skill_id, pack_id, harness, install_path, name,
       detected_at, last_seen_at)
     VALUES ($1, $2, 'claude', $3, $4, $5, $6)`,
    [`sk-${PACK_ID}`, PACK_ID, INSTALL_PATH, SKILL_NAME, detectedAt, lastSeenAt]
  );
}

test("ISS-11317: listSkills reports the LATEST invocation instant", async () => {
  const { db, prisma, close } = await openTestPrisma();
  try {
    await seedInstall(db, WHOLE_SECOND_CANONICAL, WHOLE_SECOND_CANONICAL);
    await seedSession(db, SESSION_A);
    await seedPromptEvent(db, "ev-whole", SESSION_A, WHOLE_SECOND);
    await seedPromptEvent(db, "ev-sub", SESSION_A, SUB_SECOND);

    const skills = await listSkills(prisma);
    const skill = skills.find((s) => s.name === SKILL_NAME);
    assert.ok(skill, "the seeded skill must be listed");
    assert.equal(skill.invocationCount, 2);
    assert.equal(skill.lastUsedAt, SUB_SECOND_CANONICAL);
  } finally {
    await close();
  }
});

test("ISS-11317: listSkillInvocations leads with the LATEST instant", async () => {
  const { db, prisma, close } = await openTestPrisma();
  try {
    await seedInstall(db, WHOLE_SECOND_CANONICAL, WHOLE_SECOND_CANONICAL);
    await seedSession(db, SESSION_A);
    await seedPromptEvent(db, "ev-whole", SESSION_A, WHOLE_SECOND);
    await seedPromptEvent(db, "ev-sub", SESSION_A, SUB_SECOND);

    const invocations = await listSkillInvocations(prisma, SKILL_NAME, {
      limit: 1,
    });
    assert.equal(invocations.length, 1);
    assert.equal(invocations[0]?.eventId, "ev-sub");
    assert.equal(invocations[0]?.createdAt, SUB_SECOND);
  } finally {
    await close();
  }
});

test("ISS-11317: one un-canonicalizable row drops the window to the RAW column", async () => {
  const { db, prisma, close } = await openTestPrisma();
  try {
    await seedInstall(db, WHOLE_SECOND_CANONICAL, WHOLE_SECOND_CANONICAL);
    await seedSession(db, SESSION_A);
    await seedPromptEvent(db, "ev-whole", SESSION_A, WHOLE_SECOND);
    await seedPromptEvent(db, "ev-sub", SESSION_A, SUB_SECOND);
    await seedPromptEvent(db, "ev-invalid", SESSION_A, RANGE_INVALID);

    const skills = await listSkills(prisma);
    const skill = skills.find((s) => s.name === SKILL_NAME);
    assert.ok(skill, "the seeded skill must still be listed");
    assert.equal(
      skill.lastUsedAt,
      RANGE_INVALID,
      "raw byte MAX is the hour-24 text"
    );
  } finally {
    await close();
  }
});
