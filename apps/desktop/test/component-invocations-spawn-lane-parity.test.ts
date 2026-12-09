import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "vitest";
import { openTestDb } from "./agent-db-test-utils.js";
import { makePopulatedSession } from "./normalized-session-test-utils.js";

const TU1 = "toolu_spawn_1";
const TU2 = "toolu_spawn_2";
const SESSION_ID = "spawnparity";
const CHILD = "agent-child01";
const PARSER_AGENT_ID = `${SESSION_ID}-parser-sub-${CHILD}`;
const TWIN_AGENT_ID = `${SESSION_ID}-sub-${TU1}`;

type InvocationRow = {
  external_invocation_id: string;
  agent_id: string | null;
  provider_tool_use_id: string | null;
};

test("two delegations, one parser subagent exactly claiming the SECOND: both lanes agree", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5099-parity-"));
  const logs: string[] = [];
  const db = await openTestDb(dir, { log: (message) => logs.push(message) });
  try {
    const result = await db.importer.importSession(
      makePopulatedSession({
        sessionId: SESSION_ID,
        subagents: [
          {
            id: CHILD,
            name: "second delegation",
            type: "general-purpose",
            task: "second delegation",
            startedAt: "2026-06-07T10:00:30.000Z",
            endedAt: "2026-06-07T10:00:40.000Z",
            metadata: { spawnedByToolUseId: TU2 },
          },
        ],
        toolUses: [
          {
            name: "Agent",
            timestamp: "2026-06-07T10:00:10.000Z",
            id: TU1,
            input: { prompt: "first", subagent_type: "general-purpose" },
            resultTimestamp: "2026-06-07T10:00:35.000Z",
          },
          {
            name: "Agent",
            timestamp: "2026-06-07T10:00:30.000Z",
            id: TU2,
            input: { prompt: "second", subagent_type: "general-purpose" },
            resultTimestamp: "2026-06-07T10:00:40.000Z",
          },
        ],
      }),
      "claude"
    );
    assert.equal(result.incomplete, undefined, "import must not be incomplete");

    const agentIds = (
      await db.prisma.client.$queryRawUnsafe<{ id: string }[]>(
        "SELECT id FROM agents WHERE session_id = $1 AND type = 'subagent' ORDER BY id",
        SESSION_ID
      )
    ).map((row) => row.id);
    assert.deepEqual(agentIds, [PARSER_AGENT_ID, TWIN_AGENT_ID]);

    const invocations = await db.prisma.client.$queryRawUnsafe<InvocationRow[]>(
      "SELECT external_invocation_id, agent_id, provider_tool_use_id FROM agent_component_invocations WHERE session_id = $1 AND external_invocation_id LIKE 'subagent:%' ORDER BY provider_tool_use_id",
      SESSION_ID
    );
    assert.deepEqual(invocations, [
      {
        external_invocation_id: `subagent:${TU1}`,
        agent_id: TWIN_AGENT_ID,
        provider_tool_use_id: TU1,
      },
      {
        external_invocation_id: `subagent:${CHILD}`,
        agent_id: PARSER_AGENT_ID,
        provider_tool_use_id: TU2,
      },
    ]);

    const dropReports = logs.filter(
      (line) => line.includes("dropped") && line.includes("agent_id")
    );
    assert.deepEqual(dropReports, []);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("mixed-alias contest: the invocation row cannot name a contested child while the agents lane keeps the fallback", async () => {
  const sessionId = "spawnparitymix";
  const callId = "call_mix1";
  const providerId = "toolu_mix1";
  const childProviderClaim = "agent-mixprov";
  const childTranscriptClaim = "agent-mixtranscript";
  const twinAgentId = `${sessionId}-sub-${callId}`;
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5105-parity-mix-"));
  const db = await openTestDb(dir);
  try {
    const result = await db.importer.importSession(
      makePopulatedSession({
        sessionId,
        subagents: [
          {
            id: childProviderClaim,
            name: "claims the provider id",
            type: "general-purpose",
            task: "contested work",
            startedAt: "2026-06-07T10:00:30.000Z",
            endedAt: "2026-06-07T10:00:40.000Z",
            metadata: { spawnedByToolUseId: providerId },
          },
          {
            id: childTranscriptClaim,
            name: "claims the transcript id",
            type: "general-purpose",
            task: "contested work",
            startedAt: "2026-06-07T10:00:30.000Z",
            endedAt: "2026-06-07T10:00:40.000Z",
            metadata: { spawnedByToolUseId: callId },
          },
        ],
        toolUses: [
          {
            name: "Agent",
            timestamp: "2026-06-07T10:00:30.000Z",
            id: callId,
            providerToolUseId: providerId,
            input: { prompt: "contested", subagent_type: "general-purpose" },
            resultTimestamp: "2026-06-07T10:00:40.000Z",
          },
        ],
      }),
      "claude"
    );
    assert.equal(result.incomplete, undefined, "import must not be incomplete");

    const agentIds = (
      await db.prisma.client.$queryRawUnsafe<{ id: string }[]>(
        "SELECT id FROM agents WHERE session_id = $1 AND type = 'subagent' ORDER BY id",
        sessionId
      )
    ).map((row) => row.id);
    assert.ok(
      agentIds.includes(twinAgentId),
      "the agents lane keeps the fallback row for a contested delegation"
    );

    const contested = await db.prisma.client.$queryRawUnsafe<InvocationRow[]>(
      "SELECT external_invocation_id, agent_id, provider_tool_use_id FROM agent_component_invocations WHERE session_id = $1 AND provider_tool_use_id = $2 AND external_invocation_id LIKE 'subagent:%'",
      sessionId,
      providerId
    );
    assert.deepEqual(contested, [
      {
        external_invocation_id: `subagent:${providerId}`,
        agent_id: twinAgentId,
        provider_tool_use_id: providerId,
      },
    ]);

    const contestedAgentIds = [
      `${sessionId}-parser-sub-${childProviderClaim}`,
      `${sessionId}-parser-sub-${childTranscriptClaim}`,
    ];
    const misattributed = await db.prisma.client.$queryRawUnsafe<
      InvocationRow[]
    >(
      "SELECT external_invocation_id, agent_id, provider_tool_use_id FROM agent_component_invocations WHERE session_id = $1 AND provider_tool_use_id IS NOT NULL AND agent_id IN ($2, $3)",
      sessionId,
      contestedAgentIds[0],
      contestedAgentIds[1]
    );
    assert.deepEqual(
      misattributed,
      [],
      "no delegation-anchored invocation may point at a contested child"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("provider-keyed claim: both lanes honor providerToolUseId when it differs from the transcript id", async () => {
  const sessionId = "spawnparityprov";
  const callId1 = "call_x1";
  const callId2 = "call_x2";
  const prov1 = "toolu_prov_1";
  const prov2 = "toolu_prov_2";
  const child = "agent-child02";
  const parserAgentId = `${sessionId}-parser-sub-${child}`;
  const twinAgentId = `${sessionId}-sub-${callId1}`;
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5099-parity-prov-"));
  const logs: string[] = [];
  const db = await openTestDb(dir, { log: (message) => logs.push(message) });
  try {
    const result = await db.importer.importSession(
      makePopulatedSession({
        sessionId,
        subagents: [
          {
            id: child,
            name: "second delegation",
            type: "general-purpose",
            task: "second delegation",
            startedAt: "2026-06-07T10:00:30.000Z",
            endedAt: "2026-06-07T10:00:40.000Z",
            metadata: { spawnedByToolUseId: prov2 },
          },
        ],
        toolUses: [
          {
            name: "Agent",
            timestamp: "2026-06-07T10:00:10.000Z",
            id: callId1,
            providerToolUseId: prov1,
            input: { prompt: "first", subagent_type: "general-purpose" },
            resultTimestamp: "2026-06-07T10:00:35.000Z",
          },
          {
            name: "Agent",
            timestamp: "2026-06-07T10:00:30.000Z",
            id: callId2,
            providerToolUseId: prov2,
            input: { prompt: "second", subagent_type: "general-purpose" },
            resultTimestamp: "2026-06-07T10:00:40.000Z",
          },
        ],
      }),
      "claude"
    );
    assert.equal(result.incomplete, undefined, "import must not be incomplete");

    const agentIds = (
      await db.prisma.client.$queryRawUnsafe<{ id: string }[]>(
        "SELECT id FROM agents WHERE session_id = $1 AND type = 'subagent' ORDER BY id",
        sessionId
      )
    ).map((row) => row.id);
    assert.deepEqual(agentIds, [parserAgentId, twinAgentId]);

    const invocations = await db.prisma.client.$queryRawUnsafe<InvocationRow[]>(
      "SELECT external_invocation_id, agent_id, provider_tool_use_id FROM agent_component_invocations WHERE session_id = $1 AND external_invocation_id LIKE 'subagent:%' ORDER BY provider_tool_use_id",
      sessionId
    );
    assert.deepEqual(invocations, [
      {
        external_invocation_id: `subagent:${prov1}`,
        agent_id: twinAgentId,
        provider_tool_use_id: prov1,
      },
      {
        external_invocation_id: `subagent:${child}`,
        agent_id: parserAgentId,
        provider_tool_use_id: prov2,
      },
    ]);

    const dropReports = logs.filter(
      (line) => line.includes("dropped") && line.includes("agent_id")
    );
    assert.deepEqual(dropReports, []);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
