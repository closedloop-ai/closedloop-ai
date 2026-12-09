import assert from "node:assert/strict";
import { HEADLESS_PERMISSION_MODES } from "@repo/lib/session-trace/headless";
import { test } from "vitest";
import { headlessMetadataSql } from "../src/main/database/session-analytics-sql.js";
import { buildSessionAutonomyInput } from "../src/main/database/session-trace-autonomy-input.js";
import { deriveSessionTurnBuckets } from "../src/main/database/turn-buckets.js";
import { openTestPrisma } from "./prisma-test-utils.js";

type AgreementCase = {
  id: string;
  entrypoint: string | null;
  permissionMode: string | null;
  sessionHeadless: boolean;
  entrypointHeadless: boolean;
  why: string;
};

const CASES: readonly AgreementCase[] = [
  {
    id: "sdk-cli-bypass",
    entrypoint: "sdk-cli",
    permissionMode: "bypassPermissions",
    sessionHeadless: true,
    entrypointHeadless: true,
    why: "the produce-loop shape: both legs fire, both consumers agree",
  },
  {
    id: "sdk-ts-plain",
    entrypoint: "sdk-ts",
    permissionMode: null,
    sessionHeadless: true,
    entrypointHeadless: true,
    why: "the `sdk-` prefix alone is enough for both",
  },
  {
    id: "codex-exec",
    entrypoint: "codex_exec",
    permissionMode: null,
    sessionHeadless: true,
    entrypointHeadless: true,
    why: "the `exec` token alone is enough for both",
  },
  {
    id: "cli-bypass",
    entrypoint: "cli",
    permissionMode: "bypassPermissions",
    sessionHeadless: true,
    entrypointHeadless: false,
    why: "THE deliberate asymmetry — a person at a keyboard with permissions skipped",
  },
  {
    id: "codex-sdk-ts",
    entrypoint: "codex_sdk_ts",
    permissionMode: null,
    sessionHeadless: false,
    entrypointHeadless: false,
    why: "the IDE transport carries `sdk` but is a human typing (golden f04610b7)",
  },
  {
    id: "cli-plain",
    entrypoint: "cli",
    permissionMode: "default",
    sessionHeadless: false,
    entrypointHeadless: false,
    why: "the plain interactive session both consumers must leave alone",
  },
  {
    id: "opencode-plain",
    entrypoint: "opencode",
    permissionMode: null,
    sessionHeadless: false,
    entrypointHeadless: false,
    why: "the largest single population in the live corpus, interactive on both",
  },
  {
    id: "unknown-harness",
    entrypoint: "sdkcli",
    permissionMode: null,
    sessionHeadless: false,
    entrypointHeadless: false,
    why: "ISS-7260: an unrecognized value defaults interactive on BOTH consumers",
  },
  {
    id: "no-signals",
    entrypoint: null,
    permissionMode: null,
    sessionHeadless: false,
    entrypointHeadless: false,
    why: "absent signals are positive-evidence-only: never headless",
  },
];

const HUMAN_TS = "2026-08-01T10:00:00.000Z";

function metadataFor(entry: AgreementCase): string {
  const metadata: Record<string, unknown> = {
    messages: [{ role: "human", timestamp: HUMAN_TS }],
    tokenSeries: [],
  };
  if (entry.entrypoint !== null) {
    metadata.entrypoint = entry.entrypoint;
  }
  if (entry.permissionMode !== null) {
    metadata.permissionMode = entry.permissionMode;
  }
  return JSON.stringify(metadata);
}

test("ISS-7260: the write-time rollup SQL classifies exactly as the expectation table says", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    for (const entry of CASES) {
      await prisma.write((client) =>
        client.$executeRawUnsafe(
          `INSERT INTO sessions (id, status, started_at, metadata) VALUES ($1,$2,$3,$4)
           ON CONFLICT(id) DO UPDATE SET metadata = excluded.metadata`,
          entry.id,
          "inactive",
          HUMAN_TS,
          metadataFor(entry)
        )
      );
    }
    const rows = await prisma.read((r) =>
      r.$queryRawUnsafe<{ id: string; headless: number }[]>(
        `SELECT s.id AS id,
                CASE WHEN ${headlessMetadataSql("s.metadata")} THEN 1 ELSE 0 END AS headless
         FROM sessions s ORDER BY s.id`
      )
    );
    const bySql = new Map(
      rows.map((row) => [row.id, Number(row.headless) === 1])
    );
    for (const entry of CASES) {
      assert.equal(
        bySql.get(entry.id),
        entry.sessionHeadless,
        `${entry.id}: ${entry.why}`
      );
    }
  } finally {
    await close();
  }
});

test("ISS-7260: the per-turn buckets suppress the human turn on exactly the same sessions", () => {
  for (const entry of CASES) {
    const buckets = deriveSessionTurnBuckets(
      entry.id,
      metadataFor(entry),
      false
    );
    const humanTurns = buckets
      .filter((bucket) => bucket.turnKind === "human")
      .reduce((total, bucket) => total + bucket.turnCount, 0);
    assert.equal(
      humanTurns,
      entry.sessionHeadless ? 0 : 1,
      `${entry.id}: ${entry.why}`
    );
  }
});

test("ISS-7260: the autonomy input consults the entrypoint leg only, and that is the ONLY disagreement", () => {
  const disagreements: string[] = [];
  for (const entry of CASES) {
    const input = buildSessionAutonomyInput({
      entrypoint: entry.entrypoint,
      hasTranscript: true,
      timelineRows: [
        { eventType: "UserMessage", createdAt: HUMAN_TS, label: "prompt" },
      ],
      tokenEvents: [],
    });
    assert.equal(
      input.headless,
      entry.entrypointHeadless,
      `${entry.id}: ${entry.why}`
    );
    if (input.headless !== entry.sessionHeadless) {
      disagreements.push(entry.id);
    }
  }
  assert.deepEqual(
    disagreements,
    ["cli-bypass"],
    "autonomy and the Insights consumers may only disagree on an interactive entrypoint carrying bypassPermissions"
  );
  assert.deepEqual(
    [...HEADLESS_PERMISSION_MODES],
    ["bypassPermissions"],
    "a new headless permission mode needs its own agreement case before it ships"
  );
});

test("ISS-7260: the autonomy input does not consult permissionMode even when handed one", () => {
  const withPermissionMode = {
    entrypoint: "cli",
    hasTranscript: true,
    timelineRows: [
      { eventType: "UserMessage", createdAt: HUMAN_TS, label: "prompt" },
    ],
    tokenEvents: [],
    permissionMode: "bypassPermissions",
  };
  assert.equal(buildSessionAutonomyInput(withPermissionMode).headless, false);
  assert.equal(
    buildSessionAutonomyInput({
      ...withPermissionMode,
      entrypoint: "sdk-cli",
    }).headless,
    true
  );
});

test("ISS-7260: every case that disagrees does so for the documented reason", () => {
  for (const entry of CASES) {
    if (entry.sessionHeadless === entry.entrypointHeadless) {
      continue;
    }
    assert.equal(entry.permissionMode, "bypassPermissions", entry.id);
    assert.equal(entry.entrypointHeadless, false, entry.id);
    assert.equal(entry.sessionHeadless, true, entry.id);
  }
});
