import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ClaudeCodeTranscriptAttribution } from "@repo/api/src/types/desktop-claude-code-telemetry-sync";
import type { NormalizedSession } from "@repo/lib/harness/types";
import { describe, test } from "vitest";
import { ClaudeCodeTelemetrySyncLocalError } from "../src/main/agent-sync/claude-code-telemetry-sync-service.js";
import { createClaudeCodeTelemetrySyncStore } from "../src/main/database/claude-code-telemetry-sync-store.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { ClaudeCodeAttributionSource } from "../src/main/otel/claude-code-otel-attribution.js";
import { loadClaudeCodeTelemetryCandidates } from "../src/main/otel/claude-code-telemetry-candidates.js";
import { makeSession } from "./normalized-session-test-utils.js";

const NOW = "2026-09-21T17:00:00.000Z";
const INVOKED_AT = "2026-09-21T17:00:01.000Z";
const OBSERVED_AT = "2026-09-21T17:00:02.000Z";
const LATER_INVOKED_AT = "2026-09-21T17:00:03.000Z";
const LATER_OBSERVED_AT = "2026-09-21T17:00:04.000Z";
const SESSION_ID = "session-attribution-rewalk";
const SOURCE_KEY = "claude_code_telemetry:target-1";
const HARNESS_SKILL = "rollback";

type Db = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

function session(
  commands: readonly string[],
  extra: Partial<NormalizedSession> = {}
): NormalizedSession {
  return makeSession({
    sessionId: SESSION_ID,
    startedAt: NOW,
    endedAt: "2026-09-21T17:05:00.000Z",
    messages: commands.map((text) => ({
      role: "human",
      timestamp: INVOKED_AT,
      text,
    })),
    slashCommands: commands.map((name) => ({ name, timestamp: INVOKED_AT })),
    ...extra,
  });
}

async function insertCostEvent(
  db: Db,
  id = "cost-rollback",
  observedAt = OBSERVED_AT
): Promise<void> {
  await db.prisma.write((client) =>
    client.$executeRawUnsafe(
      `INSERT INTO claude_code_cost_event
       (id, session_id, model, cost_usd, observed_at, attribution_key,
        attribution_source, skill_name, data_revision, created_at)
     VALUES ($1, $2, 'claude-opus-4', 0.25, $3, $4, $5, $6, 1, $7)`,
      id,
      SESSION_ID,
      observedAt,
      `skill:${HARNESS_SKILL}`,
      ClaudeCodeAttributionSource.HarnessOtel,
      HARNESS_SKILL,
      NOW
    )
  );
}

async function owed(db: Db) {
  const store = createClaudeCodeTelemetrySyncStore(db.prisma);
  return await store.loadPendingSessions(SOURCE_KEY, 10);
}

async function deliverOwed(db: Db, afterSelection?: () => Promise<void>) {
  const store = createClaudeCodeTelemetrySyncStore(
    afterSelection ? interleavedPrisma(db, afterSelection) : db.prisma
  );
  const pending = await store.loadPendingSessions(SOURCE_KEY, 10);
  for (const entry of pending) {
    await store.recordDelivered(
      SOURCE_KEY,
      entry.sessionId,
      entry.observedTo,
      entry.attributionDigest
    );
  }
  return pending.map((entry) => ({
    sessionId: entry.sessionId,
    observedTo: entry.observedTo,
    verdict: entry.session.components?.[0]?.skillTranscriptAttribution,
  }));
}

async function withDeliveredSession(
  body: (
    db: Db,
    first: Awaited<ReturnType<typeof deliverOwed>>
  ) => Promise<void>
): Promise<void> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss14312-rewalk-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.sqlite"),
    detectBillingMode: () => "metered_api",
    now: () => NOW,
  });
  try {
    await db.importer.importSession(session(["/deploy"]), "claude");
    await insertCostEvent(db);
    await body(db, await deliverOwed(db));
  } finally {
    await db.close();
    await rm(dir, { force: true, recursive: true });
  }
}

function interleavedPrisma(
  db: Db,
  hook: () => Promise<void>
): Pick<Db["prisma"], "read" | "write"> {
  let fired = false;
  return {
    write: db.prisma.write,
    read: (fn) =>
      db.prisma.read((client) =>
        fn(
          new Proxy(client, {
            get(target, property, receiver) {
              const value = Reflect.get(target, property, receiver);
              if (
                property !== "$queryRawUnsafe" ||
                typeof value !== "function"
              ) {
                return value;
              }
              return async (...args: unknown[]) => {
                const rows = await value.apply(target, args);
                if (!fired && String(args[0]).includes("latest_observed_at")) {
                  fired = true;
                  await hook();
                }
                return rows;
              };
            },
          })
        )
      ),
  };
}

const FIRST_DELIVERY = [
  {
    sessionId: SESSION_ID,
    observedTo: OBSERVED_AT,
    verdict: ClaudeCodeTranscriptAttribution.Unmatched,
  },
];

describe("ISS-14312 the telemetry verdict follows a re-derivation", () => {
  test("a joinable change re-owes the session once and the re-send carries the new verdict", async () => {
    await withDeliveredSession(async (db, first) => {
      assert.deepEqual(first, FIRST_DELIVERY);
      assert.deepEqual(await owed(db), []);

      await db.importer.importSession(
        session(["/deploy", `/${HARNESS_SKILL}`]),
        "claude"
      );

      assert.deepEqual(await deliverOwed(db), [
        {
          sessionId: SESSION_ID,
          observedTo: OBSERVED_AT,
          verdict: ClaudeCodeTranscriptAttribution.Matched,
        },
      ]);
      assert.deepEqual(await owed(db), []);
    });
  });

  test("an identical re-derivation does not re-owe the session", async () => {
    await withDeliveredSession(async (db, first) => {
      assert.deepEqual(first, FIRST_DELIVERY);
      await db.importer.importSession(session(["/deploy"]), "claude");

      assert.deepEqual(await owed(db), []);
    });
  });

  test("a repeat call of an already-derived component does not re-owe the session", async () => {
    await withDeliveredSession(async (db, first) => {
      assert.deepEqual(first, FIRST_DELIVERY);
      await db.importer.importSession(
        makeSession({
          sessionId: SESSION_ID,
          startedAt: NOW,
          endedAt: "2026-09-21T17:05:00.000Z",
          messages: [
            { role: "human", timestamp: INVOKED_AT, text: "/deploy" },
            { role: "human", timestamp: LATER_INVOKED_AT, text: "/deploy" },
          ],
          slashCommands: [
            { name: "/deploy", timestamp: INVOKED_AT },
            { name: "/deploy", timestamp: LATER_INVOKED_AT },
          ],
        }),
        "claude"
      );
      const invocations = await db.prisma.client.$queryRawUnsafe<
        { count: bigint | number }[]
      >(
        "SELECT COUNT(*) AS count FROM agent_component_invocations WHERE session_id = $1",
        SESSION_ID
      );
      assert.equal(
        Number(invocations[0]?.count),
        2,
        "the re-derivation must have written the second call"
      );

      assert.deepEqual(await owed(db), []);
    });
  });

  test("inputs that change and change back during a delivery leave the session owed", async () => {
    await withDeliveredSession(async (db, first) => {
      assert.deepEqual(first, FIRST_DELIVERY);
      await insertCostEvent(db, "cost-later", LATER_OBSERVED_AT);
      const inFlight = await deliverOwed(db, async () => {
        await db.importer.importSession(
          session(["/deploy", `/${HARNESS_SKILL}`]),
          "claude"
        );
      });
      assert.deepEqual(inFlight, [
        {
          sessionId: SESSION_ID,
          observedTo: LATER_OBSERVED_AT,
          verdict: ClaudeCodeTranscriptAttribution.Matched,
        },
      ]);

      await db.importer.importSession(session(["/deploy"]), "claude");

      assert.deepEqual(await deliverOwed(db), [
        {
          sessionId: SESSION_ID,
          observedTo: LATER_OBSERVED_AT,
          verdict: ClaudeCodeTranscriptAttribution.Unmatched,
        },
      ]);
      assert.deepEqual(await owed(db), []);
    });
  });

  test("a change to non-joinable invocations does not re-owe the session", async () => {
    await withDeliveredSession(async (db, first) => {
      assert.deepEqual(first, FIRST_DELIVERY);
      await db.importer.importSession(
        session(["/deploy"], {
          toolUses: [{ name: "Bash", timestamp: INVOKED_AT }],
        }),
        "claude"
      );
      const kinds = await db.prisma.client.$queryRawUnsafe<
        { component_kind: string }[]
      >(
        "SELECT DISTINCT component_kind FROM agent_component_invocations WHERE session_id = $1",
        SESSION_ID
      );
      assert.ok(
        kinds.some((row) => row.component_kind === "tool"),
        "the re-derivation must have written the non-joinable row"
      );

      assert.deepEqual(await owed(db), []);
    });
  });

  test("a passed cursor is not re-owed by a joinable change", async () => {
    await withDeliveredSession(async (db, first) => {
      assert.deepEqual(first, FIRST_DELIVERY);
      await db.run(
        "UPDATE claude_code_telemetry_sync_cursor SET last_error = $1 WHERE session_id = $2",
        ClaudeCodeTelemetrySyncLocalError.PayloadRejected,
        SESSION_ID
      );
      await db.importer.importSession(
        session(["/deploy", `/${HARNESS_SKILL}`]),
        "claude"
      );

      assert.deepEqual(await owed(db), []);
    });
  });

  test("a session with no cost event left is not selected by a joinable change", async () => {
    await withDeliveredSession(async (db, first) => {
      assert.deepEqual(first, FIRST_DELIVERY);
      await db.run(
        "DELETE FROM claude_code_cost_event WHERE session_id = $1",
        SESSION_ID
      );
      await db.importer.importSession(
        session(["/deploy", `/${HARNESS_SKILL}`]),
        "claude"
      );

      const candidates = await db.prisma.read((client) =>
        loadClaudeCodeTelemetryCandidates(client, SOURCE_KEY, 10)
      );
      assert.deepEqual(candidates, []);
    });
  });
});
