import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ImportHealthEvent,
  ImportOutcome,
} from "@closedloop-ai/telemetry-contract/app";
import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";
import { TelemetryEmitMetadataKey } from "@closedloop-ai/telemetry-contract/emit";
import { TelemetryHarnessName } from "@closedloop-ai/telemetry-contract/resource";
import { metrics, trace } from "@opentelemetry/api";
import { logs } from "@opentelemetry/api-logs";
import { Harness } from "@repo/lib/harness/types";
import ts from "typescript6";
import { afterEach, test } from "vitest";
import type { DesktopOtelRuntime } from "../src/main/telemetry/app-otel-runtime.js";
import {
  buildImportHealthRecord,
  type DesktopImportHealthEventInput,
  IMPORT_HARNESS_NOT_ADVANCING_EVENT_NAME,
  IMPORT_MATERIALIZE_FAILED_EVENT_NAME,
  IMPORT_MATERIALIZE_TIMED_OUT_EVENT_NAME,
  IMPORT_SOURCES_REMAINING_EVENT_NAME,
  IMPORT_WATCH_LOST_EVENT_NAME,
} from "../src/main/telemetry/app-otel-runtime-import-health.js";
import {
  createImportHealthTracker,
  installImportHealthTracking,
} from "../src/main/telemetry/import-health-telemetry.js";
import {
  decodeRelayImportRecords,
  importerReturning,
  NO_AUTOMATIC_TICK_MS,
  type StubTransport,
  startRelayRuntime as startRelayRuntimeFixture,
} from "./helpers/import-health-fixtures.js";
import { createTracker } from "./helpers/ingest-progress-fixture.js";
import { forEachNode, parseTypeScriptFile } from "./helpers/ts-ast.js";

const WEDGED_SOURCE_COUNT = 2465;
const STALL_WARN_MS = 60_000;
const PASS_RECORD_FOR_AN_EMPTY_WINDOW = {
  kind: ImportHealthEvent.Pass,
  outcome: ImportOutcome.Empty,
  sessionsIncomplete: 0,
  sessionsPendingRevision: 0,
};
const DASHBOARD_RUNTIME_PATH = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "src",
  "main",
  "dashboard",
  "agent-capture-core.ts"
);
const INSTALL_IMPORT_HEALTH_TRACKING = "installImportHealthTracking";
const HARNESS_PROGRESS_OPTION = "reportHarnessProgress";
const MANAGER_REPORT_METHOD = "reportHarnessProgress";

type BackfillHarnessInput = Extract<
  DesktopImportHealthEventInput,
  {
    kind:
      | typeof ImportHealthEvent.SourcesRemaining
      | typeof ImportHealthEvent.HarnessNotAdvancing;
  }
>;

let activeRuntime: DesktopOtelRuntime | null = null;

afterEach(async () => {
  await activeRuntime?.shutdown();
  activeRuntime = null;
  trace.disable();
  metrics.disable();
  logs.disable();
});

test("a wedged backfill reaches the relay with its harness and its denominator", async () => {
  const { runtime, transport } = await startRelayRuntime(
    "install_import_stall_wedged"
  );
  const { tracker: ingest, clock } = createTracker();

  ingest.beginPass(Harness.Codex, WEDGED_SOURCE_COUNT);
  clock.advanceTo(clock.now() + STALL_WARN_MS);

  const installed = installImportHealthTracking({
    emitImportHealth: (input) => runtime.emitImportHealthEvent(input),
    database: {
      importer: importerReturning(),
      listImportPendingSessionIds: () => Promise.resolve([]),
    },
    reportHarnessProgress: () => ingest.reportHarnessProgress(),
    log: () => undefined,
  });

  await installed.shutdown();
  await runtime.shutdown();
  activeRuntime = null;

  const records = decodeRelayImportRecords(transport);

  const passRecord = records.find(
    (attributes) =>
      attributes[TelemetryAttribute.ImportEvent] === ImportHealthEvent.Pass
  );
  assert.equal(
    passRecord?.[TelemetryAttribute.ImportOutcome],
    ImportOutcome.Empty
  );
  assert.equal(
    passRecord?.[TelemetryAttribute.ImportSessionsPendingRevision],
    0
  );

  assert.deepEqual(
    harnessRecordsOf(records, ImportHealthEvent.SourcesRemaining),
    [{ harness: TelemetryHarnessName.Codex, remaining: WEDGED_SOURCE_COUNT }]
  );
  assert.deepEqual(
    harnessRecordsOf(records, ImportHealthEvent.HarnessNotAdvancing),
    [{ harness: TelemetryHarnessName.Codex, remaining: WEDGED_SOURCE_COUNT }]
  );

  const notAdvancing = records.find(
    (attributes) =>
      attributes[TelemetryAttribute.ImportEvent] ===
      ImportHealthEvent.HarnessNotAdvancing
  );
  assert.ok(notAdvancing);
  assert.deepEqual(
    Object.keys(notAdvancing).sort(),
    [
      TelemetryAttribute.ImportEvent,
      TelemetryAttribute.HarnessName,
      TelemetryAttribute.ImportSourcesRemaining,
      TelemetryEmitMetadataKey.SchemaName,
    ].sort()
  );
});

test("the denominator ships on every settled window, including at zero", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  const { tracker: ingest, clock } = createTracker();
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => emitted.push(input),
    listPendingRevisionSessionIds: () => Promise.resolve([]),
    reportHarnessProgress: () => ingest.reportHarnessProgress(),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });

  ingest.beginPass(Harness.Claude, 2);
  ingest.advance(Harness.Claude, 10, 20);
  await tracker.flushNow();

  ingest.advance(Harness.Claude, 20, 40);
  ingest.settlePass(Harness.Claude);
  clock.advanceTo(clock.now() + 10 * STALL_WARN_MS);
  await tracker.flushNow();
  tracker.dispose();

  assert.deepEqual(
    harnessInputsOf(emitted, ImportHealthEvent.SourcesRemaining),
    [
      {
        kind: ImportHealthEvent.SourcesRemaining,
        harness: TelemetryHarnessName.Claude,
        sourcesRemaining: 1,
      },
      {
        kind: ImportHealthEvent.SourcesRemaining,
        harness: TelemetryHarnessName.Claude,
        sourcesRemaining: 0,
      },
    ]
  );
  assert.deepEqual(
    harnessInputsOf(emitted, ImportHealthEvent.HarnessNotAdvancing),
    []
  );
});

test("a pass that settled with work left behind does not report zero", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  const { tracker: ingest } = createTracker();
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => emitted.push(input),
    listPendingRevisionSessionIds: () => Promise.resolve([]),
    reportHarnessProgress: () => ingest.reportHarnessProgress(),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });

  ingest.beginPass(Harness.Codex, 5);
  ingest.advance(Harness.Codex, 1, 1);
  ingest.advance(Harness.Codex, 1, 1);
  ingest.advance(Harness.Codex, 1, 1, false);
  ingest.settlePass(Harness.Codex);
  await tracker.flushNow();
  tracker.dispose();

  assert.deepEqual(
    harnessInputsOf(emitted, ImportHealthEvent.SourcesRemaining),
    [
      {
        kind: ImportHealthEvent.SourcesRemaining,
        harness: TelemetryHarnessName.Codex,
        sourcesRemaining: 3,
      },
    ]
  );
});

test("two wedged harnesses stay distinguishable on the wire", async () => {
  const { runtime, transport } = await startRelayRuntime(
    "install_import_stall_harnesses"
  );
  const { tracker: ingest, clock } = createTracker();

  ingest.beginPass(Harness.Codex, WEDGED_SOURCE_COUNT);
  ingest.beginPass(Harness.Claude, 100);
  clock.advanceTo(clock.now() + STALL_WARN_MS);
  ingest.advance(Harness.Claude, 5, 5);

  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => runtime.emitImportHealthEvent(input),
    listPendingRevisionSessionIds: () => Promise.resolve([]),
    reportHarnessProgress: () => ingest.reportHarnessProgress(),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });
  await tracker.flushNow();
  tracker.dispose();
  await runtime.shutdown();
  activeRuntime = null;

  const records = decodeRelayImportRecords(transport);
  assert.deepEqual(
    harnessRecordsOf(records, ImportHealthEvent.SourcesRemaining).sort(
      byHarness
    ),
    [
      { harness: TelemetryHarnessName.Claude, remaining: 99 },
      { harness: TelemetryHarnessName.Codex, remaining: WEDGED_SOURCE_COUNT },
    ]
  );
  assert.deepEqual(
    harnessRecordsOf(records, ImportHealthEvent.HarnessNotAdvancing),
    [{ harness: TelemetryHarnessName.Codex, remaining: WEDGED_SOURCE_COUNT }]
  );
});

test("no-progress-for-a-reason never fires a not-advancing record", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  const { tracker: ingest, clock } = createTracker();
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => emitted.push(input),
    listPendingRevisionSessionIds: () => Promise.resolve([]),
    reportHarnessProgress: () => ingest.reportHarnessProgress(),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });

  ingest.beginPass(Harness.Codex, WEDGED_SOURCE_COUNT);
  await tracker.flushNow();

  ingest.noteSuspended(Harness.Codex);
  clock.advanceTo(clock.now() + 10 * STALL_WARN_MS);
  await tracker.flushNow();

  ingest.noteResumed(Harness.Codex);
  ingest.settlePass(Harness.Codex);
  clock.advanceTo(clock.now() + 20 * STALL_WARN_MS);
  await tracker.flushNow();
  tracker.dispose();

  assert.deepEqual(
    harnessInputsOf(emitted, ImportHealthEvent.HarnessNotAdvancing),
    []
  );
  assert.equal(
    harnessInputsOf(emitted, ImportHealthEvent.SourcesRemaining).length,
    3
  );
});

test("a harness whose scan found nothing is absent, not reported at zero", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  const { tracker: ingest, clock } = createTracker();
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => emitted.push(input),
    listPendingRevisionSessionIds: () => Promise.resolve([]),
    reportHarnessProgress: () => ingest.reportHarnessProgress(),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });

  ingest.beginPass(Harness.Codex, 1);
  clock.advanceTo(clock.now() + 10 * STALL_WARN_MS);
  await tracker.flushNow();
  tracker.dispose();

  assert.deepEqual(
    harnessInputsOf(emitted, ImportHealthEvent.SourcesRemaining).map(
      (input) => input.harness
    ),
    [TelemetryHarnessName.Codex]
  );
});

test("an unknown collector key is dropped rather than widening the label set", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  const lines: string[] = [];
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => emitted.push(input),
    listPendingRevisionSessionIds: () => Promise.resolve([]),
    reportHarnessProgress: () => [
      { harness: "gemini", remaining: 7, notAdvancing: true },
      { harness: Harness.Cursor, remaining: 3, notAdvancing: true },
    ],
    log: (message) => lines.push(message),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });

  await tracker.flushNow();
  tracker.dispose();

  assert.deepEqual(
    harnessInputsIn(emitted).map((input) => input.harness),
    [TelemetryHarnessName.Cursor, TelemetryHarnessName.Cursor]
  );
  assert.ok(lines.some((line) => line.includes("gemini")));
});

test("a throwing report seam cannot silence the pass record", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  const lines: string[] = [];
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => emitted.push(input),
    listPendingRevisionSessionIds: () => Promise.resolve([]),
    reportHarnessProgress: () => {
      throw new Error("collector manager is being torn down");
    },
    log: (message) => lines.push(message),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });

  await tracker.flushNow();
  tracker.dispose();

  assert.deepEqual(emitted, [PASS_RECORD_FOR_AN_EMPTY_WINDOW]);
  assert.ok(lines.some((line) => line.includes("harness progress report")));
});

test("a gauge that fails to dispatch cannot take the breach record with it", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  const lines: string[] = [];
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => {
      if (input.kind === ImportHealthEvent.SourcesRemaining) {
        throw new Error("relay refused the gauge");
      }
      emitted.push(input);
    },
    listPendingRevisionSessionIds: () => Promise.resolve([]),
    reportHarnessProgress: () => [
      {
        harness: Harness.Codex,
        remaining: WEDGED_SOURCE_COUNT,
        notAdvancing: true,
      },
    ],
    log: (message) => lines.push(message),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });

  await tracker.flushNow();
  tracker.dispose();

  assert.deepEqual(emitted, [
    {
      kind: ImportHealthEvent.HarnessNotAdvancing,
      harness: TelemetryHarnessName.Codex,
      sourcesRemaining: WEDGED_SOURCE_COUNT,
    },
    PASS_RECORD_FOR_AN_EMPTY_WINDOW,
  ]);
  assert.ok(lines.some((line) => line.includes("harness progress emit")));
});

test("an abandoned pass keeps reporting the remainder it left behind", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  const { tracker: ingest } = createTracker();
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => emitted.push(input),
    listPendingRevisionSessionIds: () => Promise.resolve([]),
    reportHarnessProgress: () => ingest.reportHarnessProgress(),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });

  ingest.beginPass(Harness.Codex, WEDGED_SOURCE_COUNT);
  ingest.advance(Harness.Codex, 1, 1);
  ingest.abandonPass(Harness.Codex, "db host exited");
  await tracker.flushNow();
  tracker.dispose();

  assert.deepEqual(
    harnessInputsOf(emitted, ImportHealthEvent.SourcesRemaining),
    [
      {
        kind: ImportHealthEvent.SourcesRemaining,
        harness: TelemetryHarnessName.Codex,
        sourcesRemaining: WEDGED_SOURCE_COUNT - 1,
      },
    ]
  );
});

test("a frozen source scan reports the breach with no fabricated denominator", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  const { tracker: ingest, clock } = createTracker();
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => emitted.push(input),
    listPendingRevisionSessionIds: () => Promise.resolve([]),
    reportHarnessProgress: () => ingest.reportHarnessProgress(),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });

  ingest.markPreparing(Harness.Cursor);
  clock.advanceTo(clock.now() + STALL_WARN_MS);
  await tracker.flushNow();
  tracker.dispose();

  assert.deepEqual(harnessInputsIn(emitted), [
    {
      kind: ImportHealthEvent.HarnessNotAdvancing,
      harness: TelemetryHarnessName.Cursor,
    },
  ]);
});

test("every harness-scoped record ships under its own log-record name", () => {
  const namesByKind = [
    [
      buildImportHealthRecord({
        kind: ImportHealthEvent.SourcesRemaining,
        harness: TelemetryHarnessName.Codex,
        sourcesRemaining: 0,
      }).name,
      IMPORT_SOURCES_REMAINING_EVENT_NAME,
    ],
    [
      buildImportHealthRecord({
        kind: ImportHealthEvent.HarnessNotAdvancing,
        harness: TelemetryHarnessName.Codex,
        sourcesRemaining: WEDGED_SOURCE_COUNT,
      }).name,
      IMPORT_HARNESS_NOT_ADVANCING_EVENT_NAME,
    ],
    [
      buildImportHealthRecord({
        kind: ImportHealthEvent.WatchLost,
        harness: TelemetryHarnessName.Copilot,
      }).name,
      IMPORT_WATCH_LOST_EVENT_NAME,
    ],
    [
      buildImportHealthRecord({
        kind: ImportHealthEvent.MaterializeFailed,
        harness: TelemetryHarnessName.OpenCode,
      }).name,
      IMPORT_MATERIALIZE_FAILED_EVENT_NAME,
    ],
    [
      buildImportHealthRecord({
        kind: ImportHealthEvent.MaterializeTimedOut,
        harness: TelemetryHarnessName.OpenCode,
      }).name,
      IMPORT_MATERIALIZE_TIMED_OUT_EVENT_NAME,
    ],
  ];

  for (const [built, expected] of namesByKind) {
    assert.equal(built, expected);
  }

  const built = namesByKind.map(([name]) => name);
  assert.equal(
    new Set(built).size,
    built.length,
    "two harness-scoped kinds must not ship under one record name"
  );
});

test("the dashboard runtime hands the tracker a harness-progress seam", () => {
  const source = parseTypeScriptFile(DASHBOARD_RUNTIME_PATH);

  const holder = harnessProgressHolderName(source);
  assert.ok(holder);
  assert.equal(assignsIdentifier(source, holder), true);
});

test("the collector harness keys and the telemetry label set are one set", () => {
  assert.deepEqual(
    Object.values(Harness).slice().sort(),
    Object.values(TelemetryHarnessName).slice().sort()
  );
});

test("a wedged harness keeps reporting across a collector stop/start", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  const { tracker: ingest, clock } = createTracker();

  ingest.beginPass(Harness.Codex, WEDGED_SOURCE_COUNT);
  ingest.settlePass(Harness.Codex);

  ingest.resetForStop();
  assert.equal(
    ingest.isFirstPassPending(Harness.Codex),
    true,
    "a harness that never landed its sources must be re-armed for tracking"
  );

  ingest.beginPass(Harness.Codex, WEDGED_SOURCE_COUNT);
  clock.advanceTo(clock.now() + STALL_WARN_MS);

  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => emitted.push(input),
    listPendingRevisionSessionIds: () => Promise.resolve([]),
    reportHarnessProgress: () => ingest.reportHarnessProgress(),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });
  await tracker.flushNow();
  tracker.dispose();

  assert.deepEqual(
    harnessInputsOf(emitted, ImportHealthEvent.SourcesRemaining).map(
      (input) => [input.harness, input.sourcesRemaining] as const
    ),
    [[TelemetryHarnessName.Codex, WEDGED_SOURCE_COUNT]]
  );
  assert.deepEqual(
    harnessInputsOf(emitted, ImportHealthEvent.HarnessNotAdvancing).map(
      (input) => input.harness
    ),
    [TelemetryHarnessName.Codex]
  );
});

test("a harness that finished cleanly stays gated across the same restart", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  const { tracker: ingest, clock } = createTracker();

  ingest.beginPass(Harness.Claude, 2);
  ingest.advance(Harness.Claude, 0, 0);
  ingest.advance(Harness.Claude, 0, 0);
  ingest.settlePass(Harness.Claude);

  ingest.resetForStop();
  assert.equal(ingest.isFirstPassPending(Harness.Claude), false);

  clock.advanceTo(clock.now() + 10 * STALL_WARN_MS);
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => emitted.push(input),
    listPendingRevisionSessionIds: () => Promise.resolve([]),
    reportHarnessProgress: () => ingest.reportHarnessProgress(),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });
  await tracker.flushNow();
  tracker.dispose();

  assert.deepEqual(harnessInputsIn(emitted), []);
});

async function startRelayRuntime(
  installationId: string
): Promise<{ runtime: DesktopOtelRuntime; transport: StubTransport }> {
  const started = await startRelayRuntimeFixture(installationId);
  activeRuntime = started.runtime;
  return started;
}

function harnessRecordsOf(
  records: Record<string, unknown>[],
  kind: BackfillHarnessInput["kind"]
): { harness: unknown; remaining: unknown }[] {
  return records
    .filter((attributes) => attributes[TelemetryAttribute.ImportEvent] === kind)
    .map((attributes) => ({
      harness: attributes[TelemetryAttribute.HarnessName],
      remaining: attributes[TelemetryAttribute.ImportSourcesRemaining],
    }));
}

function harnessInputsIn(
  emitted: DesktopImportHealthEventInput[]
): BackfillHarnessInput[] {
  return emitted.filter(isBackfillHarnessInput);
}

function harnessInputsOf(
  emitted: DesktopImportHealthEventInput[],
  kind: BackfillHarnessInput["kind"]
): BackfillHarnessInput[] {
  return harnessInputsIn(emitted).filter((input) => input.kind === kind);
}

function isBackfillHarnessInput(
  input: DesktopImportHealthEventInput
): input is BackfillHarnessInput {
  return (
    input.kind === ImportHealthEvent.SourcesRemaining ||
    input.kind === ImportHealthEvent.HarnessNotAdvancing
  );
}

function byHarness(
  left: { harness: unknown },
  right: { harness: unknown }
): number {
  return String(left.harness).localeCompare(String(right.harness));
}

function isInstallImportHealthTrackingCall(
  node: ts.Node
): node is ts.CallExpression {
  return (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === INSTALL_IMPORT_HEALTH_TRACKING
  );
}

function harnessProgressHolderName(source: ts.SourceFile): string | undefined {
  let holder: string | undefined;
  forEachNode(source, (node) => {
    if (!isInstallImportHealthTrackingCall(node)) {
      return;
    }
    const [argument] = node.arguments;
    if (argument === undefined || !ts.isObjectLiteralExpression(argument)) {
      return;
    }
    for (const property of argument.properties) {
      if (
        ts.isPropertyAssignment(property) &&
        ts.isIdentifier(property.name) &&
        property.name.text === HARNESS_PROGRESS_OPTION
      ) {
        holder = reportMethodReceiver(property.initializer) ?? holder;
      }
    }
  });
  return holder;
}

function reportMethodReceiver(node: ts.Node): string | undefined {
  let receiver: string | undefined;
  forEachNode(node, (inner) => {
    if (
      ts.isPropertyAccessExpression(inner) &&
      inner.name.text === MANAGER_REPORT_METHOD &&
      ts.isIdentifier(inner.expression)
    ) {
      receiver = inner.expression.text;
    }
  });
  return receiver;
}

function assignsIdentifier(source: ts.SourceFile, name: string): boolean {
  let assigned = false;
  forEachNode(source, (node) => {
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isIdentifier(node.left) &&
      node.left.text === name &&
      ts.isIdentifier(node.right)
    ) {
      assigned = true;
    }
  });
  return assigned;
}
