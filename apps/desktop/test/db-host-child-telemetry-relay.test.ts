import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, test } from "vitest";
import {
  DbHostResponseKind,
  type DbHostTelemetryResponse,
} from "../src/main/database/db-host/db-host-protocol.js";
import { createDbHostTelemetryRelaySink } from "../src/main/database/db-host/db-host-telemetry-relay.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { DB_HOST_TELEMETRY_REFUSED_CATEGORY as REFUSED_CATEGORY } from "../src/main/telemetry/db-host-telemetry-refusal.js";
import { Observability } from "../src/main/telemetry/observability.js";
import {
  CollectorRecordsDroppedReason,
  DbHostTelemetryRefusalReason,
  type TelemetryEventPayload,
} from "../src/main/telemetry/telemetry-protocol.js";
import { setTelemetryRelaySink } from "../src/main/telemetry/telemetry-relay-sink.js";
import type { EnrichedTelemetryEvent } from "../src/main/telemetry/telemetry-service.js";
import { deliverChildMessages } from "./db-host-fake-child-support.js";

const tempDirs: string[] = [];
let previousClaudeHome: string | undefined;

afterEach(async () => {
  setTelemetryRelaySink(null);
  Observability.reset();
  if (previousClaudeHome === undefined) {
    Reflect.deleteProperty(process.env, "CLAUDE_HOME");
  } else {
    process.env.CLAUDE_HOME = previousClaudeHome;
  }
  previousClaudeHome = undefined;
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))
  );
});

const NANOSECOND_EPOCH = 1_720_000_000_000_000_000;

const SESSION_ID = "iss7109-relay";
const SUBAGENT_ID = "agent-relay_1";

const RELAY_DROP_LOG_RE = /db-host telemetry relay: dropped a child event/;
const RELAY_POST_FAILURE_RE = /could not post a collector\.records_dropped/;
const DROPPED_TWO_RECORDS_RE = /dropped 2 tool-use record\(s\)/;

const SAMPLE_EVENT: TelemetryEventPayload = {
  severity: "error",
  category: "collector.records_dropped",
  message: "Collector dropped 2 record(s) it had already read.",
  trace: {},
  diagnostics: {
    collectorRecordsDropped: {
      reason: CollectorRecordsDroppedReason.UnreadableTimestamp,
      count: 2,
    },
  },
};

class DataCloneError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DataCloneError";
  }
}

async function makeRunDir(prefix: string): Promise<string> {
  previousClaudeHome = process.env.CLAUDE_HOME;
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

type ChildRun = {
  posted: DbHostTelemetryResponse[];
  logs: string[];
  agentId: string | undefined;
  subagentsDir: string;
};

async function runDropInChildProcessConditions(
  dir: string,
  relayInstalled: boolean
): Promise<ChildRun> {
  const claudeHome = path.join(dir, "claude-home");
  process.env.CLAUDE_HOME = claudeHome;
  const projectDir = path.join(claudeHome, "projects", "claude-project");
  const subagentsDir = path.join(projectDir, SESSION_ID, "subagents");
  const parentTranscript = path.join(projectDir, `${SESSION_ID}.jsonl`);
  await mkdir(subagentsDir, { recursive: true });
  await writeFile(parentTranscript, "{}\n", "utf8");
  const toolUseBlock = (id: string, name: string) => ({
    type: "tool_use",
    id,
    name,
    input: { file_path: `src/${id}.ts` },
  });
  await writeFile(
    path.join(subagentsDir, `${SUBAGENT_ID}.jsonl`),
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

  const posted: DbHostTelemetryResponse[] = [];
  const logs: string[] = [];
  if (relayInstalled) {
    setTelemetryRelaySink(
      createDbHostTelemetryRelaySink({
        post: (message) => posted.push(message),
        log: (message) => logs.push(message),
      })
    );
  }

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
      { session_id: SESSION_ID, cwd: path.join(dir, "workspace") },
      "claude"
    );
    await db.processEvent(
      "PreToolUse",
      {
        session_id: SESSION_ID,
        tool_name: "Task",
        tool_input: {
          subagent_type: "engineer",
          description: "Relay an unreadable stamp",
          prompt: "scan it",
          agent_id: SUBAGENT_ID,
        },
      },
      "claude"
    );
    await db.processEvent(
      "SubagentStop",
      {
        session_id: SESSION_ID,
        tool_name: "Task",
        transcript_path: parentTranscript,
      },
      "claude"
    );
    const agents = await db.agents.getBySession(SESSION_ID);
    return {
      posted,
      logs,
      agentId: agents.find((agent) => agent.subagentType === "engineer")?.id,
      subagentsDir,
    };
  } finally {
    await db.close();
  }
}

function deliverToMain(messages: unknown[]): {
  telemetry: EnrichedTelemetryEvent[];
  logs: string[];
} {
  const telemetry: EnrichedTelemetryEvent[] = [];
  const logs: string[] = [];
  setTelemetryRelaySink(null);
  Observability.init({ telemetrySend: (event) => telemetry.push(event) });
  deliverChildMessages(messages, (message) => logs.push(message));
  return { telemetry, logs };
}

test("a drop event raised in db-host-child conditions reaches main's monitored transport", async () => {
  const dir = await makeRunDir("iss7109-relay-");

  const child = await runDropInChildProcessConditions(dir, true);

  const dropCrossings = child.posted.filter(
    (message) =>
      message.kind === DbHostResponseKind.Telemetry &&
      message.event.category === "collector.records_dropped"
  );
  assert.equal(dropCrossings.length, 1);
  const crossing = dropCrossings[0];
  assert.equal(crossing?.kind, DbHostResponseKind.Telemetry);
  assert.equal(crossing?.event.category, "collector.records_dropped");

  const localReport = child.logs.find((message) =>
    message.includes("unreadable timestamp")
  );
  assert.ok(localReport, `no local report in: ${JSON.stringify(child.logs)}`);
  assert.ok(child.agentId);
  assert.ok(localReport.includes(`agent=${child.agentId}`));

  const postedBeforeDelivery = child.posted.length;
  const delivered = deliverToMain([structuredClone(crossing)]);
  const dropped = delivered.telemetry.filter(
    (event) => event.category === "collector.records_dropped"
  );
  assert.equal(dropped.length, 1);
  assert.equal(dropped[0]?.severity, "error");
  assert.deepEqual(dropped[0]?.diagnostics?.collectorRecordsDropped, {
    reason: CollectorRecordsDroppedReason.UnreadableTimestamp,
    count: 2,
  });
  const emitted = JSON.stringify(dropped[0]);
  assert.ok(!emitted.includes(child.subagentsDir));
  assert.ok(!emitted.includes(SESSION_ID));

  assert.equal(child.posted.length, postedBeforeDelivery);
});

test("the ISS-6417 local half is unchanged by the relay", async () => {
  const dir = await makeRunDir("iss7109-norelay-");

  const child = await runDropInChildProcessConditions(dir, false);

  assert.ok(child.agentId);
  const localReport = child.logs.find((message) =>
    message.includes("unreadable timestamp")
  );
  assert.ok(localReport, `no local report in: ${JSON.stringify(child.logs)}`);
  assert.match(localReport, DROPPED_TWO_RECORDS_RE);
  assert.ok(localReport.includes(`agent=${child.agentId}`));
  assert.ok(localReport.includes(`session=${SESSION_ID}`));
});

test("both Observability emit points prefer the installed relay over the local transport", () => {
  const relayed: TelemetryEventPayload[] = [];
  const transport: EnrichedTelemetryEvent[] = [];
  Observability.init({ telemetrySend: (event) => transport.push(event) });
  setTelemetryRelaySink((event) => relayed.push(event));

  Observability.getTelemetryEmitter().emit({
    severity: "error",
    category: "collector.records_dropped",
    message: "raised through the public emitter",
    diagnostics: {
      collectorRecordsDropped: {
        reason: CollectorRecordsDroppedReason.UnreadableTimestamp,
        count: 1,
      },
    },
  });
  Observability.tokenCostPricingMiss({
    model: "iss7109-unpriced",
    surface: "trace_activity",
    resolveReason: () => "no_match",
  });

  assert.deepEqual(
    relayed.map((event) => event.category),
    ["collector.records_dropped", "token_cost.pricing_miss"]
  );
  assert.deepEqual(
    transport,
    [],
    "an emit that reached the local transport never left the child"
  );
});

test("the sink absorbs a failed post, and a failed post whose own report also fails", () => {
  const logs: string[] = [];
  const postFails = createDbHostTelemetryRelaySink({
    post: () => {
      throw new DataCloneError("could not be cloned");
    },
    log: (message) => logs.push(message),
  });
  postFails(SAMPLE_EVENT);
  assert.equal(logs.length, 1);
  assert.match(logs[0] ?? "", RELAY_POST_FAILURE_RE);

  const bothFail = createDbHostTelemetryRelaySink({
    post: () => {
      throw new DataCloneError("could not be cloned");
    },
    log: () => {
      throw new Error("parentPort is gone");
    },
  });
  bothFail(SAMPLE_EVENT);
});

test("a newer child's unknown category and extra diagnostics still cross", () => {
  const delivered = deliverToMain([
    {
      kind: DbHostResponseKind.Telemetry,
      event: {
        severity: "warn",
        category: "collector.quarantine_swept",
        message: "a category this build has never heard of",
        diagnostics: { extra: { sweptRows: 4, unknownFutureField: true } },
      },
    },
  ]);

  assert.equal(delivered.telemetry.length, 1);
  assert.equal(delivered.telemetry[0]?.category, "collector.quarantine_swept");
  assert.deepEqual(delivered.telemetry[0]?.diagnostics?.extra, {
    sweptRows: 4,
    unknownFutureField: true,
  });
  assert.deepEqual(
    delivered.logs.filter((message) => RELAY_DROP_LOG_RE.test(message)),
    []
  );
});

test("an unknown response kind is ignored, and a malformed telemetry payload is refused out loud", () => {
  const delivered = deliverToMain([
    { kind: "collector-quarantine-report", count: 3 },
    { kind: DbHostResponseKind.Telemetry, event: { message: "no severity" } },
    { kind: DbHostResponseKind.Telemetry },
  ]);

  assert.deepEqual(
    delivered.telemetry.map((event) => event.category),
    [REFUSED_CATEGORY, REFUSED_CATEGORY]
  );
  const refusals = delivered.logs.filter((message) =>
    RELAY_DROP_LOG_RE.test(message)
  );
  assert.equal(refusals.length, 2);
});

test("a refused child telemetry event reaches the monitored transport with its reason", () => {
  const delivered = deliverToMain([
    { kind: DbHostResponseKind.Telemetry, event: { message: "no severity" } },
  ]);

  assert.equal(delivered.telemetry.length, 1);
  const [event] = delivered.telemetry;
  assert.equal(event.category, REFUSED_CATEGORY);
  assert.equal(event.severity, "error");
  assert.equal(
    event.diagnostics?.dbHostTelemetryRefused?.reason,
    DbHostTelemetryRefusalReason.InvalidSeverity
  );
});

test("a well-formed child telemetry event is relayed and emits no refusal", () => {
  const delivered = deliverToMain([
    { kind: DbHostResponseKind.Telemetry, event: SAMPLE_EVENT },
  ]);

  assert.deepEqual(
    delivered.telemetry.map((event) => event.category),
    [SAMPLE_EVENT.category]
  );
  assert.equal(
    delivered.telemetry.filter((event) => event.category === REFUSED_CATEGORY)
      .length,
    0
  );
  assert.deepEqual(
    delivered.logs.filter((message) => RELAY_DROP_LOG_RE.test(message)),
    []
  );
});

test("each unroutable field is reported as its own bounded reason", () => {
  const cases: [unknown, string][] = [
    [undefined, DbHostTelemetryRefusalReason.NotAnObject],
    ["a string", DbHostTelemetryRefusalReason.NotAnObject],
    [
      { severity: "critical", category: "c", message: "m" },
      DbHostTelemetryRefusalReason.InvalidSeverity,
    ],
    [
      { severity: "error", category: "", message: "m" },
      DbHostTelemetryRefusalReason.MissingCategory,
    ],
    [
      { severity: "error", category: "c", message: 42 },
      DbHostTelemetryRefusalReason.MissingMessage,
    ],
    [
      {
        severity: "error",
        category: "c",
        message: "m",
        diagnostics: { logTail: {} },
      },
      DbHostTelemetryRefusalReason.UnknownShape,
    ],
  ];

  const produced = new Set<string>();
  for (const [event, expected] of cases) {
    const delivered = deliverToMain([
      { kind: DbHostResponseKind.Telemetry, event },
    ]);
    assert.equal(delivered.telemetry.length, 1);
    const reason = delivered.telemetry[0].diagnostics?.dbHostTelemetryRefused
      ?.reason as string | undefined;
    assert.equal(reason, expected);
    if (reason !== undefined) {
      produced.add(reason);
    }
  }

  assert.deepEqual(
    [...produced].sort(),
    [...Object.values(DbHostTelemetryRefusalReason)].sort()
  );
});

test("a mistyped known diagnostics field is refused as unknown_shape instead of vanishing in enrichEvent", () => {
  const delivered = deliverToMain([
    {
      kind: DbHostResponseKind.Telemetry,
      event: {
        severity: "error",
        category: "collector.records_dropped",
        message: "a child event whose logTail is an object, not a string",
        diagnostics: { logTail: {} },
      },
    },
  ]);

  assert.equal(delivered.telemetry.length, 1);
  const [event] = delivered.telemetry;
  assert.equal(event.category, REFUSED_CATEGORY);
  assert.equal(event.severity, "error");
  assert.equal(
    event.diagnostics?.dbHostTelemetryRefused?.reason,
    DbHostTelemetryRefusalReason.UnknownShape
  );
  assert.equal(
    delivered.logs.filter((message) => RELAY_DROP_LOG_RE.test(message)).length,
    1
  );
});

test("an unknown diagnostics key rides through beside a well-formed known one", () => {
  const delivered = deliverToMain([
    {
      kind: DbHostResponseKind.Telemetry,
      event: {
        severity: "warn",
        category: "collector.records_dropped",
        message: "a newer child's diagnostics",
        diagnostics: {
          logTail: "a genuine string tail",
          somethingThisBuildHasNeverHeardOf: { nested: true },
        },
      },
    },
  ]);

  assert.deepEqual(
    delivered.telemetry.map((relayed) => relayed.category),
    ["collector.records_dropped"]
  );
  assert.equal(
    delivered.telemetry[0]?.diagnostics?.logTail,
    "a genuine string tail"
  );
  assert.deepEqual(
    delivered.logs.filter((message) => RELAY_DROP_LOG_RE.test(message)),
    []
  );
});

test("a refusal carries no content from the event it refused", () => {
  const secret = "transcript-text-that-must-not-travel";
  const delivered = deliverToMain([
    {
      kind: DbHostResponseKind.Telemetry,
      event: { severity: "nope", category: secret, message: secret },
    },
  ]);

  assert.equal(delivered.telemetry.length, 1);
  const serialized = JSON.stringify(delivered.telemetry[0]);
  assert.equal(serialized.includes(secret), false);
  assert.deepEqual(delivered.telemetry[0].diagnostics?.dbHostTelemetryRefused, {
    reason: DbHostTelemetryRefusalReason.InvalidSeverity,
  });
});
