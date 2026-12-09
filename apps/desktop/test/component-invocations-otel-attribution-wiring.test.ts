import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  AgentComponentInvocationAttributionSource,
  AgentComponentInvocationEvidenceClass,
} from "@repo/api/src/types/agent-component-invocation";
import { describe, test } from "vitest";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { ClaudeCodeAttributionSource } from "../src/main/otel/claude-code-otel-attribution.js";
import { makeSession } from "./normalized-session-test-utils.js";

const NOW = "2026-09-21T17:00:00.000Z";
const INVOKED_AT = "2026-09-21T17:00:01.000Z";
const SESSION_ID = "session-otel-attribution";
const ATTRIBUTED = "/deploy";
const UNATTRIBUTED = "/rollback";

type Db = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

function twoCommandSession(): ReturnType<typeof makeSession> {
  return makeSession({
    sessionId: SESSION_ID,
    startedAt: NOW,
    endedAt: "2026-09-21T17:05:00.000Z",
    messages: [
      { role: "human", timestamp: INVOKED_AT, text: ATTRIBUTED },
      { role: "human", timestamp: INVOKED_AT, text: UNATTRIBUTED },
    ],
    slashCommands: [
      { name: ATTRIBUTED, timestamp: INVOKED_AT },
      { name: UNATTRIBUTED, timestamp: INVOKED_AT },
    ],
  });
}

async function insertCostEvent(db: Db, skillName: string): Promise<void> {
  await db.prisma.write((client) =>
    client.$executeRawUnsafe(
      `INSERT INTO claude_code_cost_event
       (id, session_id, model, cost_usd, observed_at, attribution_key,
        attribution_source, skill_name, data_revision, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1, $9)`,
      `cost-${skillName}`,
      SESSION_ID,
      "claude-opus-4",
      0.25,
      INVOKED_AT,
      `skill:${skillName}`,
      ClaudeCodeAttributionSource.HarnessOtel,
      skillName,
      NOW
    )
  );
}

async function insertAgentCostEvent(db: Db, agentName: string): Promise<void> {
  await db.prisma.write((client) =>
    client.$executeRawUnsafe(
      `INSERT INTO claude_code_cost_event
       (id, session_id, model, cost_usd, observed_at, attribution_key,
        attribution_source, agent_name, data_revision, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1, $9)`,
      `cost-agent-${agentName}`,
      SESSION_ID,
      "claude-opus-4",
      0.5,
      INVOKED_AT,
      `agent:${agentName}`,
      ClaudeCodeAttributionSource.HarnessOtel,
      agentName,
      NOW
    )
  );
}

type StoredAxes = { evidenceClass: string; attributionSource: string | null };

function axesByKey(db: Db): Promise<Record<string, StoredAxes>> {
  return db.prisma.client
    .$queryRawUnsafe<
      {
        component_key: string;
        evidence_class: string;
        attribution_source: string | null;
      }[]
    >(
      `SELECT component_key, evidence_class, attribution_source
         FROM agent_component_invocations
        WHERE session_id = $1
        ORDER BY component_key`,
      SESSION_ID
    )
    .then((rows) =>
      Object.fromEntries(
        rows.map((row) => [
          row.component_key,
          {
            evidenceClass: row.evidence_class,
            attributionSource: row.attribution_source,
          },
        ])
      )
    );
}

async function withDb(
  prefix: string,
  body: (db: Db) => Promise<void>
): Promise<void> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.sqlite"),
    detectBillingMode: () => "metered_api",
    now: () => NOW,
  });
  try {
    await body(db);
  } finally {
    await db.close();
    await rm(dir, { force: true, recursive: true });
  }
}

describe("ISS-10720 OTel attribution reaches the stored invocation row", () => {
  test("the importer stamps the named component and leaves its sibling alone", async () => {
    await withDb("aci-otel-attribution-", async (db) => {
      await db.importer.importSession(twoCommandSession(), "claude");
      const beforeJoin = await axesByKey(db);
      assert.equal(
        beforeJoin[ATTRIBUTED].attributionSource,
        null,
        "the stamp must come from the counter, not from importing at all"
      );

      await insertCostEvent(db, "deploy");
      await db.importer.importSession(twoCommandSession(), "claude");

      const afterJoin = await axesByKey(db);
      assert.equal(
        afterJoin[ATTRIBUTED].attributionSource,
        AgentComponentInvocationAttributionSource.HarnessOtel
      );
      assert.equal(
        beforeJoin[ATTRIBUTED].evidenceClass,
        AgentComponentInvocationEvidenceClass.None
      );
      assert.equal(
        afterJoin[ATTRIBUTED].evidenceClass,
        AgentComponentInvocationEvidenceClass.OtelCounter
      );
      assert.deepEqual(afterJoin[UNATTRIBUTED], beforeJoin[UNATTRIBUTED]);
      assert.equal(afterJoin[UNATTRIBUTED].attributionSource, null);
    });
  });

  test("the importer SEATS a subagent the transcript never derived, and re-seats the same row", async () => {
    await withDb("aci-otel-seat-", async (db) => {
      await db.importer.importSession(twoCommandSession(), "claude");
      const beforeSeat = await seatedRows(db);
      assert.deepEqual(
        beforeSeat,
        [],
        "the transcript alone must derive no subagent here"
      );

      await insertAgentCostEvent(db, "Reviewer");
      await db.importer.importSession(twoCommandSession(), "claude");

      const afterSeat = await seatedRows(db);
      assert.equal(afterSeat.length, 1);
      assert.equal(afterSeat[0].component_key, "reviewer");
      assert.equal(
        afterSeat[0].attribution_source,
        AgentComponentInvocationAttributionSource.HarnessOtel,
        "the row exists only because OTel said so and must record that"
      );
      assert.equal(
        afterSeat[0].evidence_class,
        AgentComponentInvocationEvidenceClass.OtelCounter
      );
      assert.equal(afterSeat[0].invoked_at, null);
      assert.equal(afterSeat[0].anchor_kind, "session");

      await db.importer.importSession(twoCommandSession(), "claude");
      const afterRerun = await seatedRows(db);
      assert.equal(afterRerun.length, 1);
      assert.equal(
        afterRerun[0].external_invocation_id,
        afterSeat[0].external_invocation_id
      );
    });
  });

  test("an unmatched SKILL tuple seats nothing — one harness key names both a skill and a /command", async () => {
    await withDb("aci-otel-no-seat-", async (db) => {
      await db.importer.importSession(twoCommandSession(), "claude");
      const before = await axesByKey(db);

      await insertCostEvent(db, "nowhere");
      await db.importer.importSession(twoCommandSession(), "claude");

      const after = await axesByKey(db);
      assert.deepEqual(
        Object.keys(after).sort(),
        Object.keys(before).sort(),
        "a skill tuple the transcript missed must stay a counter"
      );
    });
  });
});

function seatedRows(db: Db): Promise<
  {
    component_key: string;
    external_invocation_id: string;
    attribution_source: string | null;
    evidence_class: string;
    invoked_at: string | null;
    anchor_kind: string;
  }[]
> {
  return db.prisma.client.$queryRawUnsafe(
    `SELECT component_key, external_invocation_id, attribution_source,
            evidence_class, invoked_at, anchor_kind
       FROM agent_component_invocations
      WHERE session_id = $1 AND component_kind = 'subagent'
      ORDER BY component_key`,
    SESSION_ID
  );
}
