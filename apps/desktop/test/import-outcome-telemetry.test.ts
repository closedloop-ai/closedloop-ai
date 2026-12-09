import assert from "node:assert/strict";
import {
  AppTelemetrySchema,
  ImportGroupLabel,
  ImportHealthEvent,
  ImportIngestFailure,
  ImportOutcome,
} from "@closedloop-ai/telemetry-contract/app";
import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";
import { TelemetryEmitMetadataKey } from "@closedloop-ai/telemetry-contract/emit";
import { TelemetryHarnessName } from "@closedloop-ai/telemetry-contract/resource";
import { metrics, trace } from "@opentelemetry/api";
import { logs } from "@opentelemetry/api-logs";
import { afterEach, test } from "vitest";
import type { ImportResult } from "../src/main/dashboard/agent-dashboard-db-types.js";
import type { DesktopOtelRuntime } from "../src/main/telemetry/app-otel-runtime.js";
import {
  buildImportHealthRecord,
  type DesktopImportHealthEventInput,
} from "../src/main/telemetry/app-otel-runtime-import-health.js";
import {
  createImportHealthTracker,
  installImportHealthTracking,
} from "../src/main/telemetry/import-health-telemetry.js";
import {
  decodeRelayImportRecords,
  HARNESS,
  importerReturning,
  NO_AUTOMATIC_TICK_MS,
  SESSION,
  startRelayRuntime,
} from "./helpers/import-health-fixtures.js";

let activeRuntime: DesktopOtelRuntime | null = null;

afterEach(async () => {
  await activeRuntime?.shutdown();
  activeRuntime = null;
  trace.disable();
  metrics.disable();
  logs.disable();
});

test("a zero-session import reaches the relay as an explicit empty outcome", async () => {
  const { runtime, transport } = await startRelayRuntime(
    "install_import_outcome_empty"
  );
  activeRuntime = runtime;

  let sampleCalls = 0;
  const installed = installImportHealthTracking({
    emitImportHealth: (input) => runtime.emitImportHealthEvent(input),
    database: {
      importer: importerReturning(),
      listImportPendingSessionIds: () => {
        sampleCalls++;
        return Promise.resolve([]);
      },
    },
    log: () => undefined,
  });

  await installed.shutdown();
  await runtime.shutdown();
  activeRuntime = null;

  assert.equal(sampleCalls, 1);

  const records = decodeRelayImportRecords(transport);
  assert.equal(records.length, 1);
  const [record] = records;
  assert.equal(
    record?.[TelemetryAttribute.ImportEvent],
    ImportHealthEvent.Pass
  );
  assert.equal(record?.[TelemetryAttribute.ImportOutcome], ImportOutcome.Empty);
  assert.equal(record?.[TelemetryAttribute.ImportSessionsIncomplete], 0);
  assert.equal(record?.[TelemetryAttribute.ImportSessionsPendingRevision], 0);
  assert.deepEqual(
    Object.keys(record ?? {}).sort(),
    [
      TelemetryAttribute.ImportEvent,
      TelemetryAttribute.ImportOutcome,
      TelemetryAttribute.ImportSessionsIncomplete,
      TelemetryAttribute.ImportSessionsPendingRevision,
      TelemetryEmitMetadataKey.SchemaName,
    ].sort()
  );
});

test("an all-zero window still carries the record ISS-6336's counters ride", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => emitted.push(input),
    listPendingRevisionSessionIds: () => Promise.resolve([]),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });

  await tracker.flushNow();

  assert.deepEqual(emitted, [
    {
      kind: ImportHealthEvent.Pass,
      outcome: ImportOutcome.Empty,
      sessionsIncomplete: 0,
      sessionsPendingRevision: 0,
    },
  ]);
  tracker.dispose();
});

test("sources that never land are wedged, not empty", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  let innerCalls = 0;
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => emitted.push(input),
    listPendingRevisionSessionIds: () => Promise.resolve([]),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });

  const wrapped = tracker.wrapImporter({
    importSession: () => {
      innerCalls++;
      return new Promise<ImportResult>(() => undefined);
    },
  });
  const inFlight = Promise.resolve(wrapped.importSession(SESSION, HARNESS));
  const settled = await Promise.race([
    inFlight.then(() => "settled"),
    Promise.resolve("pending"),
  ]);
  await tracker.flushNow();

  assert.equal(innerCalls, 1);
  assert.equal(settled, "pending");
  assert.deepEqual(emitted, [
    {
      kind: ImportHealthEvent.Pass,
      outcome: ImportOutcome.Wedged,
      sessionsIncomplete: 0,
      sessionsPendingRevision: 0,
    },
  ]);
  tracker.dispose();
});

test("an import that never settles stays wedged in every later window", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  let innerCalls = 0;
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => emitted.push(input),
    listPendingRevisionSessionIds: () => Promise.resolve([]),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });

  const wrapped = tracker.wrapImporter({
    importSession: () => {
      innerCalls++;
      return new Promise<ImportResult>(() => undefined);
    },
  });
  const inFlight = Promise.resolve(wrapped.importSession(SESSION, HARNESS));
  const settlementProbe = () =>
    Promise.race([inFlight.then(() => "settled"), Promise.resolve("pending")]);

  await tracker.flushNow();
  await tracker.flushNow();
  await tracker.flushNow();

  assert.equal(innerCalls, 1);
  assert.equal(await settlementProbe(), "pending");
  const wedgedWindow = {
    kind: ImportHealthEvent.Pass,
    outcome: ImportOutcome.Wedged,
    sessionsIncomplete: 0,
    sessionsPendingRevision: 0,
  };
  assert.deepEqual(emitted, [wedgedWindow, wedgedWindow, wedgedWindow]);
  tracker.dispose();
});

test("a window whose results wrote nothing durable is wedged, not imported", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => emitted.push(input),
    listPendingRevisionSessionIds: () => Promise.resolve([]),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });

  const wrapped = tracker.wrapImporter(
    importerReturning(
      { skipped: false, reactivated: false, failed: true },
      { skipped: true, reactivated: false },
      { skipped: true, reactivated: true }
    )
  );
  await wrapped.importSession(SESSION, HARNESS);
  await tracker.flushNow();
  await wrapped.importSession(SESSION, HARNESS);
  await tracker.flushNow();
  await wrapped.importSession(SESSION, HARNESS);
  await tracker.flushNow();
  await tracker.flushNow();

  assert.deepEqual(
    emitted.map((input) =>
      input.kind === ImportHealthEvent.Pass ? input.outcome : input.kind
    ),
    [
      ImportOutcome.Wedged,
      ImportOutcome.Wedged,
      ImportOutcome.Imported,
      ImportOutcome.Empty,
    ]
  );
  tracker.dispose();
});

test("a pass emit that fails before dispatch reports error, not silence", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  const logged: string[] = [];
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => {
      if (
        input.kind === ImportHealthEvent.Pass &&
        input.outcome !== ImportOutcome.Error
      ) {
        throw new Error("record rejected before dispatch");
      }
      emitted.push(input);
    },
    listPendingRevisionSessionIds: () => Promise.resolve([]),
    log: (message) => logged.push(message),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });

  await assert.doesNotReject(() => tracker.flushNow());

  assert.deepEqual(emitted, [
    {
      kind: ImportHealthEvent.Pass,
      outcome: ImportOutcome.Error,
      sessionsIncomplete: 0,
    },
  ]);
  assert.equal(logged.length, 1);
  tracker.dispose();
});

test("a backlog parked at the sentinel is wedged on the very first tick", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => emitted.push(input),
    listPendingRevisionSessionIds: () =>
      Promise.resolve(["parked-1", "parked-2"]),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });

  await tracker.flushNow();

  assert.deepEqual(emitted, [
    {
      kind: ImportHealthEvent.Pass,
      outcome: ImportOutcome.Wedged,
      sessionsIncomplete: 0,
      sessionsPendingRevision: 0,
    },
  ]);
  tracker.dispose();
});

test("a failing sentinel sample reports error, not a clear sentinel", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  const logged: string[] = [];
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => emitted.push(input),
    listPendingRevisionSessionIds: () =>
      Promise.reject(new Error("db host is gone")),
    log: (message) => logged.push(message),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });

  await assert.doesNotReject(() => tracker.flushNow());

  assert.deepEqual(emitted, [
    {
      kind: ImportHealthEvent.Pass,
      outcome: ImportOutcome.Error,
      sessionsIncomplete: 0,
    },
  ]);
  assert.equal(logged.length, 1);
  tracker.dispose();
});

test("a tick abandoned by the shutdown deadline emits nothing after dispose", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  let releaseSentinelRead: ((ids: string[]) => void) | undefined;
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => emitted.push(input),
    listPendingRevisionSessionIds: () =>
      new Promise<string[]>((resolve) => {
        releaseSentinelRead = resolve;
      }),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });

  const abandoned = tracker.flushNow();
  tracker.dispose();
  releaseSentinelRead?.([]);
  await abandoned;

  assert.deepEqual(emitted, []);
});

test("every emitted variant survives the strict app-schema boundary", () => {
  const variants: DesktopImportHealthEventInput[] = [
    {
      kind: ImportHealthEvent.GroupFailed,
      groupLabel: ImportGroupLabel.Events,
      count: 3,
    },
    {
      kind: ImportHealthEvent.Pass,
      outcome: ImportOutcome.Imported,
      sessionsIncomplete: 1,
      sessionsPendingRevision: 2,
    },
    {
      kind: ImportHealthEvent.Pass,
      outcome: ImportOutcome.Error,
      sessionsIncomplete: 1,
    },
    {
      kind: ImportHealthEvent.IngestFailed,
      reason: ImportIngestFailure.SourceParseThrew,
      count: 4,
    },
    {
      kind: ImportHealthEvent.SourcesRemaining,
      harness: TelemetryHarnessName.Codex,
      sourcesRemaining: 0,
    },
    {
      kind: ImportHealthEvent.HarnessNotAdvancing,
      harness: TelemetryHarnessName.Codex,
      sourcesRemaining: 2465,
    },
    {
      kind: ImportHealthEvent.HarnessNotAdvancing,
      harness: TelemetryHarnessName.Codex,
    },
  ];

  const keySets = variants.map((variant) => {
    const record = buildImportHealthRecord(variant);
    AppTelemetrySchema.parse(record.attributes);
    return Object.keys(record.attributes).sort();
  });

  assert.deepEqual(keySets, [
    [
      TelemetryAttribute.ImportEvent,
      TelemetryAttribute.ImportGroupFailedCount,
      TelemetryAttribute.ImportGroupLabel,
    ].sort(),
    [
      TelemetryAttribute.ImportEvent,
      TelemetryAttribute.ImportOutcome,
      TelemetryAttribute.ImportSessionsIncomplete,
      TelemetryAttribute.ImportSessionsPendingRevision,
    ].sort(),
    [
      TelemetryAttribute.ImportEvent,
      TelemetryAttribute.ImportOutcome,
      TelemetryAttribute.ImportSessionsIncomplete,
    ].sort(),
    [
      TelemetryAttribute.ImportEvent,
      TelemetryAttribute.ImportIngestFailure,
      TelemetryAttribute.ImportIngestFailedCount,
    ].sort(),
    [
      TelemetryAttribute.ImportEvent,
      TelemetryAttribute.HarnessName,
      TelemetryAttribute.ImportSourcesRemaining,
    ].sort(),
    [
      TelemetryAttribute.ImportEvent,
      TelemetryAttribute.HarnessName,
      TelemetryAttribute.ImportSourcesRemaining,
    ].sort(),
    [TelemetryAttribute.ImportEvent, TelemetryAttribute.HarnessName].sort(),
  ]);
});

test("import.outcome is a closed set", () => {
  assert.deepEqual(Object.values(ImportOutcome), [
    "imported",
    "empty",
    "wedged",
    "error",
  ]);
});

test("a no-op settling across a window reset does not hide a refusal", async () => {
  const outcomes: string[] = [];
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => {
      if (input.kind === ImportHealthEvent.Pass) {
        outcomes.push(input.outcome);
      }
    },
    listPendingRevisionSessionIds: () => Promise.resolve([]),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });
  let releaseNoOp: (result: ImportResult) => void = () => undefined;
  const importer = tracker.wrapImporter({
    importSession: () =>
      new Promise<ImportResult>((resolve) => {
        releaseNoOp = resolve;
      }),
  });
  const refusals = tracker.wrapImporter(
    importerReturning({ skipped: true, reactivated: false })
  );

  const noOp = importer.importSession(SESSION, HARNESS);
  await tracker.flushNow();
  releaseNoOp({ skipped: true, reactivated: false, unchanged: true });
  await noOp;
  await refusals.importSession(SESSION, HARNESS);
  await tracker.flushNow();

  assert.deepEqual(outcomes, [ImportOutcome.Wedged, ImportOutcome.Wedged]);
  tracker.dispose();
});
