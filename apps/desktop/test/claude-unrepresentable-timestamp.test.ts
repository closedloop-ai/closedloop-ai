import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, test } from "vitest";
import { parseSessionFile } from "../src/main/collectors/claude/claude-parser.js";
import { scanSubagentTranscriptStream } from "../src/main/collectors/parsing/subagent-scanner.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { extractTranscriptTokens } from "../src/main/database/transcript.js";
import { reportCollectorRecordsDropped } from "../src/main/telemetry/collector-records-dropped-telemetry.js";
import { Observability } from "../src/main/telemetry/observability.js";
import { CollectorRecordsDroppedReason } from "../src/main/telemetry/telemetry-protocol.js";
import type { EnrichedTelemetryEvent } from "../src/main/telemetry/telemetry-service.js";
import {
  cleanupTempDirs,
  makeTempDir,
  writeClaudeTranscript,
} from "./normalized-session-test-utils.js";
import {
  assistantLine,
  DELEGATING_ONLY_PARENT,
  editBlock,
  INPUT_TOKENS_PER_TURN,
  MODEL,
  OUTPUT_TOKENS_PER_TURN,
} from "./sidecar-diff-stats-fixtures.js";

afterEach(cleanupTempDirs);
afterEach(() => {
  Observability.reset();
});

const NANOSECOND_EPOCH = 1_720_000_000_000_000_000;

const OVERFLOWING_LITERAL_LINE =
  '{"type":"tool_use","id":"toolu_inf","name":"Grep","timestamp":1e999}';

const DROPPED_TWO_RECORDS_RE = /dropped 2 tool-use record\(s\)/;

function sidecarWithUnrepresentableStamps(): string {
  const filePath = path.join(makeTempDir("iss6417-"), "agent-lane.jsonl");
  writeFileSync(
    filePath,
    `${[
      JSON.stringify({
        type: "tool_use",
        id: "toolu_first",
        name: "Read",
        timestamp: "2026-08-06T10:00:01.000Z",
        input: { file_path: "/test/first.ts" },
      }),
      JSON.stringify({
        type: "tool_use",
        id: "toolu_nanos",
        name: "Bash",
        timestamp: NANOSECOND_EPOCH,
        input: { command: "ls" },
      }),
      OVERFLOWING_LITERAL_LINE,
      JSON.stringify({
        type: "tool_use",
        id: "toolu_last",
        name: "Write",
        timestamp: "2026-08-06T10:00:09.000Z",
        input: { file_path: "/test/last.ts" },
      }),
    ].join("\n")}\n`,
    "utf8"
  );
  return filePath;
}

test("a sidecar's readable tool uses survive an unrepresentable stamp beside them", async () => {
  const filePath = sidecarWithUnrepresentableStamps();

  const result = await scanSubagentTranscriptStream(
    filePath,
    "ses-1",
    "agent-lane"
  );

  assert.deepEqual(
    result.toolUses.map((toolUse) => ({
      toolUseId: toolUse.toolUseId,
      toolName: toolUse.toolName,
      timestamp: toolUse.timestamp,
    })),
    [
      {
        toolUseId: "toolu_first",
        toolName: "Read",
        timestamp: "2026-08-06T10:00:01.000Z",
      },
      { toolUseId: "toolu_nanos", toolName: "Bash", timestamp: null },
      { toolUseId: "toolu_inf", toolName: "Grep", timestamp: null },
      {
        toolUseId: "toolu_last",
        toolName: "Write",
        timestamp: "2026-08-06T10:00:09.000Z",
      },
    ]
  );
});

test("the boot importer keeps a sidecar's tokens and diffs past an unrepresentable stamp", async () => {
  const parentFile = writeClaudeTranscript(
    "ses-iss6417",
    DELEGATING_ONLY_PARENT,
    {
      subagents: {
        lane: [
          assistantLine("u_a", "req_a", "msg_a", [
            editBlock("toolu_a", "/test/a.ts"),
          ]),
          {
            type: "tool_use",
            id: "toolu_nanos",
            name: "Bash",
            timestamp: NANOSECOND_EPOCH,
            input: { command: "ls" },
          },
          assistantLine("u_b", "req_b", "msg_b", [
            editBlock("toolu_b", "/test/b.ts"),
          ]),
        ],
      },
    }
  );

  const parsed = await parseSessionFile(parentFile);

  assert.deepEqual(parsed?.tokensByModel?.[MODEL], {
    input: 3 * INPUT_TOKENS_PER_TURN,
    output: 3 * OUTPUT_TOKENS_PER_TURN,
    cacheRead: 0,
    cacheWrite: 0,
  });
  assert.deepEqual(parsed?.diffStats, {
    filesChanged: 2,
    linesAdded: 4,
    linesRemoved: 2,
  });
  assert.deepEqual(
    parsed?.subagents?.[0]?.toolUses?.map((toolUse) => toolUse.name),
    ["Edit", "Bash", "Edit"]
  );
});

const UNREADABLE_STAMP_TRANSCRIPT_MODEL = "claude-sonnet-4-5-20260929";

function transcriptWithUnrepresentableStamps(): string {
  const filePath = path.join(makeTempDir("iss6417-tokens-"), "session.jsonl");
  const usage = (input: number, output: number) => ({
    input_tokens: input,
    output_tokens: output,
  });
  writeFileSync(
    filePath,
    `${[
      JSON.stringify({
        type: "assistant",
        uuid: "u_first",
        requestId: "req_first",
        timestamp: "2026-08-06T10:00:01.000Z",
        message: {
          id: "msg_first",
          model: UNREADABLE_STAMP_TRANSCRIPT_MODEL,
          usage: usage(10, 5),
        },
      }),
      JSON.stringify({
        isApiErrorMessage: true,
        uuid: "u_error",
        timestamp: NANOSECOND_EPOCH,
        message: { type: "error", error: { message: "overloaded" } },
      }),
      JSON.stringify({
        type: "assistant",
        uuid: "u_nanos",
        requestId: "req_nanos",
        timestamp: NANOSECOND_EPOCH,
        message: {
          id: "msg_nanos",
          model: UNREADABLE_STAMP_TRANSCRIPT_MODEL,
          usage: usage(100, 50),
        },
      }),
      JSON.stringify({
        type: "assistant",
        uuid: "u_last",
        requestId: "req_last",
        timestamp: "2026-08-06T10:00:09.000Z",
        message: {
          id: "msg_last",
          model: UNREADABLE_STAMP_TRANSCRIPT_MODEL,
          usage: usage(1, 2),
        },
      }),
    ].join("\n")}\n`,
    "utf8"
  );
  return filePath;
}

test("the token reader keeps a transcript's usage past an unrepresentable stamp", () => {
  const filePath = transcriptWithUnrepresentableStamps();

  const extract = extractTranscriptTokens(filePath);

  assert.deepEqual(
    extract?.tokensByModel.get(UNREADABLE_STAMP_TRANSCRIPT_MODEL),
    {
      input: 111,
      output: 57,
      cacheRead: 0,
      cacheWrite: 0,
    }
  );
  assert.equal(extract?.latestModel, UNREADABLE_STAMP_TRANSCRIPT_MODEL);
  assert.deepEqual(
    extract?.records.map((record) => record.timestamp),
    ["2026-08-06T10:00:01.000Z", "2026-08-06T10:00:09.000Z"]
  );
});

test("an unreadable sidecar stamp is reported to the monitored path, not silently dropped", async () => {
  const previousClaudeHome = process.env.CLAUDE_HOME;
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss6417-report-"));
  const claudeHome = path.join(dir, "claude-home");
  process.env.CLAUDE_HOME = claudeHome;
  const projectDir = path.join(claudeHome, "projects", "claude-project");
  const subagentsDir = path.join(projectDir, "life-report", "subagents");
  const parentTranscript = path.join(projectDir, "life-report.jsonl");
  const subagentId = "agent-report_1";
  await mkdir(subagentsDir, { recursive: true });
  await writeFile(parentTranscript, "{}\n", "utf8");
  const toolUseBlock = (id: string, name: string) => ({
    type: "tool_use",
    id,
    name,
    input: { file_path: `src/${id}.ts` },
  });
  await writeFile(
    path.join(subagentsDir, `${subagentId}.jsonl`),
    `${[
      JSON.stringify({
        type: "assistant",
        timestamp: "2026-06-07T12:01:00.000Z",
        message: { content: [toolUseBlock("toolu_ok", "Read")] },
      }),
      JSON.stringify({
        type: "assistant",
        timestamp: NANOSECOND_EPOCH,
        message: {
          content: [
            toolUseBlock("toolu_bad_a", "Bash"),
            toolUseBlock("toolu_bad_b", "Grep"),
          ],
        },
      }),
    ].join("\n")}\n`,
    "utf8"
  );

  const telemetry: EnrichedTelemetryEvent[] = [];
  Observability.init({ telemetrySend: (event) => telemetry.push(event) });
  const logs: string[] = [];
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "metered_api",
    emit: () => {},
    log: (message: string) => logs.push(message),
    now: () => "2026-06-07T12:00:00.000Z",
  });

  try {
    await db.processEvent(
      "SessionStart",
      { session_id: "life-report", cwd: path.join(dir, "workspace") },
      "claude"
    );
    await db.processEvent(
      "PreToolUse",
      {
        session_id: "life-report",
        tool_name: "Task",
        tool_input: {
          subagent_type: "engineer",
          description: "Report unreadable stamps",
          prompt: "scan it",
          agent_id: subagentId,
        },
      },
      "claude"
    );
    await db.processEvent(
      "SubagentStop",
      {
        session_id: "life-report",
        tool_name: "Task",
        transcript_path: parentTranscript,
      },
      "claude"
    );

    const events = await db.events.getBySession("life-report");
    assert.deepEqual(
      events
        .filter((event) => event.eventType === "PostToolUse")
        .map((event) => event.toolName),
      ["Read"]
    );

    const dropped = telemetry.filter(
      (event) => event.category === "collector.records_dropped"
    );
    assert.equal(dropped.length, 1);
    assert.equal(dropped[0]?.severity, "error");
    assert.deepEqual(dropped[0]?.diagnostics?.collectorRecordsDropped, {
      reason: CollectorRecordsDroppedReason.UnreadableTimestamp,
      count: 2,
    });
    const emitted = JSON.stringify(dropped[0]);
    assert.ok(!emitted.includes(subagentsDir));
    assert.ok(!emitted.includes("life-report"));

    const report = logs.find((message) =>
      message.includes("unreadable timestamp")
    );
    assert.ok(report, `no unreadable-stamp report in: ${JSON.stringify(logs)}`);
    assert.match(report, DROPPED_TWO_RECORDS_RE);
    const agents = await db.agents.getBySession("life-report");
    const subagent = agents.find((agent) => agent.subagentType === "engineer");
    assert.ok(subagent);
    assert.ok(report.includes(`agent=${subagent.id}`));
    assert.ok(report.includes("session=life-report"));
    assert.ok(report.includes(path.join(subagentsDir, `${subagentId}.jsonl`)));
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
    if (previousClaudeHome === undefined) {
      Reflect.deleteProperty(process.env, "CLAUDE_HOME");
    } else {
      process.env.CLAUDE_HOME = previousClaudeHome;
    }
  }
});

test("a hook that dropped nothing emits no drop event", () => {
  const telemetry: EnrichedTelemetryEvent[] = [];
  Observability.init({ telemetrySend: (event) => telemetry.push(event) });

  reportCollectorRecordsDropped({
    reason: CollectorRecordsDroppedReason.UnreadableTimestamp,
    count: 0,
  });

  assert.deepEqual(telemetry, []);
});
