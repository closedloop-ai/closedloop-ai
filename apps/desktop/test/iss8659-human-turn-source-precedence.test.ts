import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { upsertSessionAnalyticsRollup } from "../src/main/database/session-analytics-rollup.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { ROLLUP_OPTS } from "./rollup-options-test-utils.js";

const NOW = "2026-09-02T12:00:00.000Z";
const TS = "2026-09-02T11:00:00.000Z";

const THREE_HUMAN_MESSAGES = [
  { role: "human", timestamp: TS, text: "the parent's first prompt" },
  { role: "human", timestamp: TS, text: "the parent's second prompt" },
  { role: "human", timestamp: TS, text: "the fork's own prompt" },
];

async function rollupHumanTurns(
  metadata: string
): Promise<{ humanTurns: number; isHuman: number }> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss8659-human-turns-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "api",
    now: () => NOW,
  });
  try {
    await db.run(
      `INSERT INTO sessions (id, status, harness, started_at, ended_at, updated_at, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      "iss8659-precedence",
      "completed",
      "claude_code",
      TS,
      TS,
      NOW,
      metadata
    );
    await db.prisma.write((client) =>
      client.$transaction(async (tx) => {
        await upsertSessionAnalyticsRollup(
          tx,
          "iss8659-precedence",
          NOW,
          ROLLUP_OPTS
        );
      })
    );
    const [row] = await db.prisma.client.$queryRawUnsafe<
      { human_turns: number; is_human: number }[]
    >(
      "SELECT human_turns, is_human FROM session_analytics WHERE session_id = $1",
      "iss8659-precedence"
    );
    if (!row) {
      throw new Error("session_analytics row missing after the rollup");
    }
    return {
      humanTurns: Number(row.human_turns),
      isHuman: Number(row.is_human),
    };
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}

test("ISS-8659: userMessages WINS over the $.messages human count", async () => {
  const { humanTurns, isHuman } = await rollupHumanTurns(
    JSON.stringify({ userMessages: 1, messages: THREE_HUMAN_MESSAGES })
  );
  assert.equal(
    humanTurns,
    1,
    "the parser's own count must win; counting the rendered array credits the fork with the parent's turns"
  );
  assert.equal(
    isHuman,
    0,
    "one genuine human turn is below the threshold, so the fork is not a human session"
  );
});

test("ISS-8659: a blob with no userMessages still counts $.messages", async () => {
  const { humanTurns, isHuman } = await rollupHumanTurns(
    JSON.stringify({ messages: THREE_HUMAN_MESSAGES })
  );
  assert.equal(humanTurns, 3, "the legacy array count must still be reached");
  assert.equal(isHuman, 1, "three human turns clears the threshold");
});

test("ISS-8659: a non-numeric userMessages falls through, it does not win", async () => {
  const { humanTurns } = await rollupHumanTurns(
    JSON.stringify({ userMessages: "1", messages: THREE_HUMAN_MESSAGES })
  );
  assert.equal(
    humanTurns,
    3,
    "a string scalar is not a count; the fallback must carry it"
  );
});

test("ISS-8659: a FRACTIONAL userMessages falls through, it does not win", async () => {
  const { humanTurns } = await rollupHumanTurns(
    JSON.stringify({ userMessages: 1.5, messages: THREE_HUMAN_MESSAGES })
  );
  assert.equal(
    humanTurns,
    3,
    "a fractional count is corrupt, not a measurement; the fallback must carry it"
  );
});

test("ISS-8659: a NEGATIVE userMessages falls through, it does not win", async () => {
  const { humanTurns } = await rollupHumanTurns(
    JSON.stringify({ userMessages: -3, messages: THREE_HUMAN_MESSAGES })
  );
  assert.equal(
    humanTurns,
    3,
    "a negative count is corrupt, not a measurement; the fallback must carry it"
  );
});

test("ISS-8659: a legitimate zero still WINS over the array", async () => {
  const { humanTurns } = await rollupHumanTurns(
    JSON.stringify({ userMessages: 0, messages: THREE_HUMAN_MESSAGES })
  );
  assert.equal(
    humanTurns,
    0,
    "zero is a measured count, not a missing one; it must win over the fallback"
  );
});

test("ISS-8659: the $.messages FALLBACK also skips a fork's replayed turns", async () => {
  const { humanTurns } = await rollupHumanTurns(
    JSON.stringify({
      messages: [
        { role: "human", timestamp: TS, text: "parent", isForkReplayed: true },
        { role: "human", timestamp: TS, text: "parent", isForkReplayed: true },
        { role: "human", timestamp: TS, text: "the fork's own" },
      ],
    })
  );
  assert.equal(
    humanTurns,
    1,
    "the fallback must count only the fork's own turns, not the inherited conversation"
  );
});

test("ISS-8659: only JSON `true` is the flag — a numeric 1 is an ordinary turn", async () => {
  const { humanTurns } = await rollupHumanTurns(
    JSON.stringify({
      messages: [
        { role: "human", timestamp: TS, text: "own", isForkReplayed: 1 },
        { role: "human", timestamp: TS, text: "own", isForkReplayed: 0 },
        { role: "human", timestamp: TS, text: "own", isForkReplayed: "true" },
        { role: "human", timestamp: TS, text: "own", isForkReplayed: null },
        {
          role: "human",
          timestamp: TS,
          text: "the one real replay",
          isForkReplayed: true,
        },
      ],
    })
  );
  assert.equal(
    humanTurns,
    4,
    "every non-boolean spelling counts as an own turn; only the literal true is excluded"
  );
});
