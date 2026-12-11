import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";

const NOW = "2026-06-22T00:00:00.000Z";
const T1 = "2026-06-20T10:00:00.000Z";
const T2 = "2026-06-20T11:00:00.000Z";
const T3 = "2026-06-20T12:00:00.000Z";

test("ISS-5629: getSkills aggregates per skill in SQL with newest-event fields", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "dashboard-skill-fold-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  const db = await openSqliteAgentDatabase({
    dataDir,
    detectBillingMode: () => "metered_api",
    now: () => NOW,
  });
  const insertSkillEvent = async (
    id: string,
    sessionId: string,
    data: unknown,
    createdAt: string
  ): Promise<void> => {
    await db.run(
      `INSERT INTO events (id, session_id, event_type, tool_name, data, created_at)
       VALUES ($1, $2, 'PreToolUse', 'Skill', $3, $4)`,
      id,
      sessionId,
      JSON.stringify(data),
      createdAt
    );
  };
  try {
    for (const [id, harness] of [
      ["s-claude", "claude"],
      ["s-codex", "codex"],
    ]) {
      await db.run(
        `INSERT INTO sessions (id, name, status, started_at, updated_at, harness)
         VALUES ($1, $1, 'inactive', $2, $2, $3)`,
        id,
        T1,
        harness
      );
    }
    await insertSkillEvent(
      "e1",
      "s-claude",
      { skillName: "core/foo", description: "stale", installPath: "/old" },
      T1
    );
    await insertSkillEvent("e2", "s-claude", { skillName: "  core/foo\n" }, T2);
    await insertSkillEvent(
      "e3",
      "s-claude",
      { skillName: "core/foo", description: "fresh", installPath: "/new" },
      T3
    );
    await insertSkillEvent(
      "e6",
      "s-claude",
      { skillName: "\u2003core/foo\u00a0" },
      T2
    );
    await insertSkillEvent("e4", "s-codex", { skillName: "core/foo" }, T2);
    await insertSkillEvent(
      "e5",
      "s-claude",
      { skillName: "   ", skill: "bar" },
      T1
    );

    const skills = await db.dashboard.getSkills();
    assert.deepEqual(
      skills.map((s) => [s.id, s.invocationCount, s.lastUsedAt]),
      [
        ["claude:core:core/foo", 4, T3],
        ["codex:core:core/foo", 1, T2],
        ["claude:standalone:bar", 1, T1],
      ]
    );
    const claudeFoo = skills[0];
    assert.equal(claudeFoo?.description, "fresh");
    assert.equal(claudeFoo?.installPath, "/new");
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

const SUB_SECOND_AT = "2026-06-20T10:00:00.500Z";
const WHOLE_SECOND_AT = "2026-06-20T10:00:00Z";
const UNPARSEABLE_LATER_AT = "2026-06-25T10:00:00.000+0530";
const CANONICAL_EARLIER_AT = "2026-06-22T10:00:00.000Z";
const OFFSET_LATER_AT = "2026-06-22T23:00:00+05:00";
const UNPARSEABLE_EARLIER_AT = "2026-06-22T21:00:00.000+0530";
const NO_STAMP_AT: string | null = null;

test("ISS-6414: getSkills folds last-used by instant across mixed precision", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "dashboard-skill-instant-"));
  const dataDir = path.join(dir, "agent-dashboard.pgdata");
  const db = await openSqliteAgentDatabase({
    dataDir,
    detectBillingMode: () => "metered_api",
    now: () => NOW,
  });
  const insertSkillEvent = async (
    id: string,
    data: unknown,
    createdAt: string | null
  ): Promise<void> => {
    await db.run(
      `INSERT INTO events (id, session_id, event_type, tool_name, data, created_at)
       VALUES ($1, 's-claude', 'PreToolUse', 'Skill', $2, $3)`,
      id,
      JSON.stringify(data),
      createdAt
    );
  };
  try {
    await db.run(
      `INSERT INTO sessions (id, name, status, started_at, updated_at, harness)
       VALUES ('s-claude', 's-claude', 'inactive', $1, $1, 'claude')`,
      WHOLE_SECOND_AT
    );
    await insertSkillEvent(
      "a1",
      { skillName: "core/a", description: "newer", installPath: "/newer" },
      SUB_SECOND_AT
    );
    await insertSkillEvent(
      "a2",
      { skillName: "core/a", description: "older", installPath: "/older" },
      WHOLE_SECOND_AT
    );
    await insertSkillEvent(
      "b1",
      { skillName: "core/b", description: "older", installPath: "/older" },
      WHOLE_SECOND_AT
    );
    await insertSkillEvent(
      "b2",
      { skillName: "core/b", description: "newer", installPath: "/newer" },
      SUB_SECOND_AT
    );
    await insertSkillEvent(
      "c1",
      { skillName: "core/c", description: "older", installPath: "/older" },
      CANONICAL_EARLIER_AT
    );
    await insertSkillEvent(
      "c2",
      { skillName: "core/c", description: "newer", installPath: "/newer" },
      UNPARSEABLE_LATER_AT
    );
    await insertSkillEvent(
      "m1",
      { skillName: "core/mix", description: "newer", installPath: "/newer" },
      OFFSET_LATER_AT
    );
    await insertSkillEvent(
      "m2",
      { skillName: "core/mix", description: "older", installPath: "/older" },
      UNPARSEABLE_EARLIER_AT
    );
    await insertSkillEvent(
      "n1",
      {
        skillName: "core/nullstamp",
        description: "none",
        installPath: "/none",
      },
      NO_STAMP_AT
    );
    await insertSkillEvent(
      "n2",
      {
        skillName: "core/nullstamp",
        description: "older",
        installPath: "/older",
      },
      WHOLE_SECOND_AT
    );
    await insertSkillEvent(
      "n3",
      {
        skillName: "core/nullstamp",
        description: "newer",
        installPath: "/newer",
      },
      SUB_SECOND_AT
    );

    const skills = await db.dashboard.getSkills();

    assert.deepEqual(
      skills.map((skill) => [
        skill.name,
        skill.invocationCount,
        skill.lastUsedAt,
        skill.description,
        skill.installPath,
      ]),
      [
        ["core/c", 2, UNPARSEABLE_LATER_AT, "newer", "/newer"],
        ["core/mix", 2, OFFSET_LATER_AT, "newer", "/newer"],
        ["core/a", 2, SUB_SECOND_AT, "newer", "/newer"],
        ["core/b", 2, SUB_SECOND_AT, "newer", "/newer"],
        ["core/nullstamp", 3, SUB_SECOND_AT, "newer", "/newer"],
      ]
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
