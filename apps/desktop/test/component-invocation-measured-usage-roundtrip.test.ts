import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AgentComponentInvocationUsageMeasurement } from "@repo/api/src/types/agent-component-invocation";
import { parseClaudeTranscript } from "@repo/lib/harness/claude/parse-claude";
import { describe, test } from "vitest";
import {
  readStoredInvocationRows,
  storedRowToSyncItem,
} from "../src/main/database/component-invocation-sync-item.js";
import { type Db, openDb } from "./helpers/invocation-sync-fixtures.js";
import { staleRebuildFromStoredRows } from "./helpers/stored-rebuild.js";

const SESSION_ID = "iss7795-roundtrip";

function transcriptLines(): string[] {
  return [
    JSON.stringify({
      type: "assistant",
      uuid: "00000000-0000-4000-8000-0000000000a1",
      timestamp: "2026-08-23T09:00:00.000Z",
      requestId: "req_open",
      message: {
        id: "msg_open",
        model: "claude-opus-4-8",
        content: [
          { type: "tool_use", id: "toolu_plain_read", name: "Read", input: {} },
          {
            type: "tool_use",
            id: "toolu_measured_skill",
            name: "Skill",
            input: { skill: "code-review" },
          },
        ],
        usage: {
          input_tokens: 11,
          output_tokens: 22,
          cache_read_input_tokens: 33,
          cache_creation_input_tokens: 44,
        },
      },
    }),
    JSON.stringify({
      type: "assistant",
      uuid: "00000000-0000-4000-8000-0000000000a2",
      timestamp: "2026-08-23T09:00:05.000Z",
      requestId: "req_body",
      attributionSkill: "code-review",
      message: {
        id: "msg_body",
        model: "claude-opus-4-8",
        content: [{ type: "text", text: "reviewing" }],
        usage: {
          input_tokens: 7,
          output_tokens: 13,
          cache_read_input_tokens: 100,
          cache_creation_input_tokens: 5,
        },
      },
    }),
  ];
}

type StoredTelemetry = {
  component_key: string;
  model: string | null;
  input_tokens: bigint | null;
  output_tokens: bigint | null;
  cache_read_tokens: bigint | null;
  cache_write_tokens: bigint | null;
  usage_measurement: string | null;
};

async function materializeTranscript(db: Db): Promise<void> {
  const session = await parseClaudeTranscript(transcriptLines(), {
    sessionId: SESSION_ID,
  });
  if (!session) {
    throw new Error("fixture must parse into a session");
  }
  await db.importer.importSession(session, "claude");
}

describe("ISS-7795 measured usage reaches the store and the wire", () => {
  test("persists the harness-reported counts on the skill row", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss7795-roundtrip-"));
    const db = await openDb(dir);
    try {
      await materializeTranscript(db);

      const rows = await db.prisma.read((reader) =>
        reader.$queryRawUnsafe<StoredTelemetry[]>(
          `SELECT component_key, model, input_tokens, output_tokens,
                  cache_read_tokens, cache_write_tokens, usage_measurement
             FROM agent_component_invocations
            WHERE session_id = $1 AND component_kind = 'skill'`,
          SESSION_ID
        )
      );
      const stored = rows.find((row) => row.component_key === "code-review");

      assert.ok(stored, "the skill invocation must be persisted");
      assert.equal(stored.model, "claude-opus-4-8");
      assert.equal(stored.input_tokens, 7n);
      assert.equal(stored.output_tokens, 13n);
      assert.equal(stored.cache_read_tokens, 100n);
      assert.equal(stored.cache_write_tokens, 5n);
      assert.equal(
        stored.usage_measurement,
        AgentComponentInvocationUsageMeasurement.Measured
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("projects the stored row onto the wire with its measurement label", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss7795-wire-"));
    const db = await openDb(dir);
    try {
      await materializeTranscript(db);

      const rows = await db.prisma.read((reader) =>
        readStoredInvocationRows(reader, SESSION_ID)
      );
      const skill = rows.find((row) => row.component_kind === "skill");
      assert.ok(skill, "the skill row must be readable for sync");
      const item = storedRowToSyncItem(skill);

      assert.equal(item.model, "claude-opus-4-8");
      assert.equal(item.inputTokens, 7);
      assert.equal(item.outputTokens, 13);
      assert.equal(item.cacheReadTokens, 100);
      assert.equal(item.cacheWriteTokens, 5);
      assert.equal(
        item.usageMeasurement,
        AgentComponentInvocationUsageMeasurement.Measured
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("keeps measured telemetry across a stored-row rebuild", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss7795-rebuild-"));
    const db = await openDb(dir);
    try {
      await materializeTranscript(db);
      await staleRebuildFromStoredRows(db, SESSION_ID);

      const rows = await db.prisma.read((reader) =>
        reader.$queryRawUnsafe<StoredTelemetry[]>(
          `SELECT component_key, model, input_tokens, output_tokens,
                  cache_read_tokens, cache_write_tokens, usage_measurement
             FROM agent_component_invocations
            WHERE session_id = $1 AND component_kind = 'skill'`,
          SESSION_ID
        )
      );
      const stored = rows.find((row) => row.component_key === "code-review");

      assert.ok(stored, "the skill invocation must survive the rebuild");
      assert.equal(stored.input_tokens, 7n);
      assert.equal(stored.model, "claude-opus-4-8");
      assert.equal(
        stored.usage_measurement,
        AgentComponentInvocationUsageMeasurement.Measured
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("leaves an unmeasured kind's telemetry NULL and unlabelled", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss7795-null-"));
    const db = await openDb(dir);
    try {
      await materializeTranscript(db);

      const rows = await db.prisma.read((reader) =>
        reader.$queryRawUnsafe<StoredTelemetry[]>(
          `SELECT component_key, model, input_tokens, output_tokens,
                  cache_read_tokens, cache_write_tokens, usage_measurement
             FROM agent_component_invocations
            WHERE session_id = $1 AND component_kind = 'tool'`,
          SESSION_ID
        )
      );

      assert.ok(
        rows.length > 0,
        "the fixture must produce at least one unmeasured-kind row"
      );
      for (const row of rows) {
        assert.equal(row.model, null);
        assert.equal(row.input_tokens, null);
        assert.equal(row.usage_measurement, null);
      }
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("ISS-10725 a stored findings funnel survives a stored-row rebuild", () => {
  test("keeps an attributed funnel, measured zero included", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss10725-rebuild-"));
    const db = await openDb(dir);
    try {
      await materializeTranscript(db);
      await db.run(
        `UPDATE agent_component_invocations
            SET findings_emitted = 6, findings_invalidated = 0
          WHERE session_id = $1 AND component_key = 'code-review'`,
        SESSION_ID
      );

      await staleRebuildFromStoredRows(db, SESSION_ID);

      const rows = await db.prisma.read((reader) =>
        reader.$queryRawUnsafe<StoredFindings[]>(
          `SELECT component_key, findings_emitted, findings_invalidated
             FROM agent_component_invocations
            WHERE session_id = $1 AND component_kind = 'skill'`,
          SESSION_ID
        )
      );
      const stored = rows.find((row) => row.component_key === "code-review");

      assert.ok(stored, "the skill invocation must survive the rebuild");
      assert.equal(stored.findings_emitted, 6n);
      assert.equal(stored.findings_invalidated, 0n);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

type StoredFindings = {
  component_key: string;
  findings_emitted: bigint | null;
  findings_invalidated: bigint | null;
};
