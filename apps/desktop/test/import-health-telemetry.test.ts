import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ImportGroupLabel,
  ImportHealthEvent,
  ImportOutcome,
} from "@closedloop-ai/telemetry-contract/app";
import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";
import { TelemetryEmitMetadataKey } from "@closedloop-ai/telemetry-contract/emit";
import { TelemetryHarnessName } from "@closedloop-ai/telemetry-contract/resource";
import { metrics, trace } from "@opentelemetry/api";
import { logs } from "@opentelemetry/api-logs";
import ts from "typescript6";
import { afterEach, test } from "vitest";
import type { Importer } from "../src/main/dashboard/agent-dashboard-db-types.js";
import {
  type WriteDispatchProbe,
  WriteDispatchState,
  WriteQueueCancelOutcome,
} from "../src/main/database/write-queue.js";
import {
  createDesktopOtelRuntime,
  type DesktopOtelRuntime,
} from "../src/main/telemetry/app-otel-runtime.js";
import type { DesktopImportHealthEventInput } from "../src/main/telemetry/app-otel-runtime-import-health.js";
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
  type StubTransport,
  stablePendingIds,
  startRelayRuntime as startRelayRuntimeFixture,
} from "./helpers/import-health-fixtures.js";
import { forEachNode, parseTypeScriptFile } from "./helpers/ts-ast.js";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const WRITE_CORE_PATH = path.join(
  TEST_DIR,
  "..",
  "src",
  "main",
  "database",
  "write-core.ts"
);

const EXPECTED_GROUP_LABELS = [
  "events",
  "token_usage",
  "token_events",
  "activity_segments",
  "link_snapshot_before",
  "artifact_links",
  "pull_requests",
  "pr_link_teardown_watermark",
  "segment_work_item_refs",
  "component_invocations",
  "link_snapshot_after",
  "sync_watermark",
  "analytics_rollup",
  "revision_seal",
  "unknown",
];

const RETIRED_GROUP_LABELS = new Set<string>([
  ImportGroupLabel.LinkSnapshotBefore,
  ImportGroupLabel.LinkSnapshotAfter,
  ImportGroupLabel.SyncWatermark,
  ImportGroupLabel.PrLinkTeardownWatermark,
]);

const LABEL_CALLEE_NAMES = new Set(["runGroup"]);

let activeRuntime: DesktopOtelRuntime | null = null;

afterEach(async () => {
  await activeRuntime?.shutdown();
  activeRuntime = null;
  trace.disable();
  metrics.disable();
  logs.disable();
});

async function startRelayRuntime(): Promise<{
  runtime: DesktopOtelRuntime;
  transport: StubTransport;
}> {
  const started = await startRelayRuntimeFixture("install_import_health");
  activeRuntime = started.runtime;
  return started;
}

test("a fault-injected import failure ships the tagged counter through the relay", async () => {
  const { runtime, transport } = await startRelayRuntime();
  const tracker = createImportHealthTracker({
    emitImportHealth: (input: DesktopImportHealthEventInput) =>
      runtime.emitImportHealthEvent(input),
    listPendingRevisionSessionIds: stablePendingIds(
      "stuck-1",
      "stuck-2",
      "stuck-3",
      "stuck-4"
    ),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });

  const wrapped = tracker.wrapImporter(
    importerReturning(
      {
        skipped: false,
        reactivated: false,
        incomplete: true,
        failedGroups: [ImportGroupLabel.ComponentInvocations],
      },
      {
        skipped: false,
        reactivated: false,
        incomplete: true,
        failedGroups: [
          ImportGroupLabel.ComponentInvocations,
          ImportGroupLabel.Events,
        ],
      }
    )
  );

  const first = await wrapped.importSession(SESSION, HARNESS);
  await wrapped.importSession(SESSION, HARNESS);
  assert.equal(first.incomplete, true);

  await tracker.flushNow();
  await tracker.flushNow();
  await runtime.shutdown();
  activeRuntime = null;

  const records = decodeRelayImportRecords(transport);
  const groupFailures = records
    .filter(
      (attributes) =>
        attributes[TelemetryAttribute.ImportEvent] ===
        ImportHealthEvent.GroupFailed
    )
    .map((attributes) => ({
      label: attributes[TelemetryAttribute.ImportGroupLabel],
      count: attributes[TelemetryAttribute.ImportGroupFailedCount],
    }));

  assert.deepEqual(
    groupFailures.sort((a, b) =>
      String(a.label).localeCompare(String(b.label))
    ),
    [
      { label: ImportGroupLabel.ComponentInvocations, count: 2 },
      { label: ImportGroupLabel.Events, count: 1 },
    ]
  );

  const passRecords = records
    .filter(
      (attributes) =>
        attributes[TelemetryAttribute.ImportEvent] === ImportHealthEvent.Pass
    )
    .map((attributes) => ({
      outcome: attributes[TelemetryAttribute.ImportOutcome],
      incomplete: attributes[TelemetryAttribute.ImportSessionsIncomplete],
      pending: attributes[TelemetryAttribute.ImportSessionsPendingRevision],
    }));

  assert.deepEqual(passRecords, [
    { outcome: ImportOutcome.Imported, incomplete: 2, pending: 0 },
    { outcome: ImportOutcome.Wedged, incomplete: 0, pending: 4 },
  ]);

  const passAttributes = records.find(
    (attributes) =>
      attributes[TelemetryAttribute.ImportEvent] === ImportHealthEvent.Pass
  );
  assert.deepEqual(
    Object.keys(passAttributes ?? {}).sort(),
    [
      TelemetryAttribute.ImportEvent,
      TelemetryAttribute.ImportOutcome,
      TelemetryAttribute.ImportSessionsIncomplete,
      TelemetryAttribute.ImportSessionsPendingRevision,
      TelemetryEmitMetadataKey.SchemaName,
    ].sort()
  );
});

test("ISS-12036: a window of byte-identical re-offers is empty, not wedged", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => emitted.push(input),
    listPendingRevisionSessionIds: () => Promise.resolve([]),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });
  const noOp = { skipped: true, reactivated: false, unchanged: true };
  const refusal = { skipped: true, reactivated: false };

  await tracker.flushNow();
  const noOps = tracker.wrapImporter(importerReturning(noOp, noOp));
  await noOps.importSession(SESSION, HARNESS);
  await noOps.importSession(SESSION, HARNESS);
  await tracker.flushNow();
  const mixed = tracker.wrapImporter(importerReturning(noOp, noOp, refusal));
  await mixed.importSession(SESSION, HARNESS);
  await mixed.importSession(SESSION, HARNESS);
  await mixed.importSession(SESSION, HARNESS);
  await tracker.flushNow();

  assert.deepEqual(
    emitted
      .filter((input) => input.kind === ImportHealthEvent.Pass)
      .map((input) =>
        input.kind === ImportHealthEvent.Pass ? input.outcome : input.kind
      ),
    [ImportOutcome.Empty, ImportOutcome.Empty, ImportOutcome.Wedged]
  );
  tracker.dispose();
});

test("a session that is merely mid-import is never counted as stuck", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  const snapshots = [
    ["importing-now"],
    ["importing-next"],
    ["importing-later"],
  ];
  let call = 0;
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => emitted.push(input),
    listPendingRevisionSessionIds: () =>
      Promise.resolve(snapshots[call++] ?? []),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });

  await tracker.flushNow();
  await tracker.flushNow();
  await tracker.flushNow();

  assert.deepEqual(
    emitted.map((input) =>
      input.kind === ImportHealthEvent.Pass
        ? {
            outcome: input.outcome,
            pending: input.sessionsPendingRevision,
          }
        : input.kind
    ),
    [
      { outcome: ImportOutcome.Wedged, pending: 0 },
      { outcome: ImportOutcome.Empty, pending: 0 },
      { outcome: ImportOutcome.Empty, pending: 0 },
    ]
  );
  tracker.dispose();
});

test("the sentinel is reported even when no import result is ever observed", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => emitted.push(input),
    listPendingRevisionSessionIds: stablePendingIds("wedged-1", "wedged-2"),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });

  await tracker.flushNow();
  await tracker.flushNow();

  assert.deepEqual(emitted, [
    {
      kind: ImportHealthEvent.Pass,
      outcome: ImportOutcome.Wedged,
      sessionsIncomplete: 0,
      sessionsPendingRevision: 0,
    },
    {
      kind: ImportHealthEvent.Pass,
      outcome: ImportOutcome.Wedged,
      sessionsIncomplete: 0,
      sessionsPendingRevision: 2,
    },
  ]);
  tracker.dispose();
});

test("import-health records carry their distinct event names on the local path", async () => {
  const runtime = createDesktopOtelRuntime({
    appVersion: "9.9.9",
    env: { CLOSEDLOOP_DEPLOYMENT_ENVIRONMENT_NAME: "desktop-prod" },
    getAppInstallationId: () => "install_import_health_local",
    isPackaged: false,
  });
  activeRuntime = runtime;
  await runtime.start();

  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => runtime.emitImportHealthEvent(input),
    listPendingRevisionSessionIds: stablePendingIds("stuck-1"),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });
  const wrapped = tracker.wrapImporter(
    importerReturning({
      skipped: false,
      reactivated: false,
      incomplete: true,
      failedGroups: [ImportGroupLabel.ComponentInvocations],
    })
  );
  await wrapped.importSession(SESSION, HARNESS);
  await tracker.flushNow();
  await runtime.shutdown();
  activeRuntime = null;

  const importRecords = runtime
    .getBufferedRecords()
    .filter(
      (record) =>
        record.attributes?.[TelemetryAttribute.ImportEvent] !== undefined
    );

  assert.deepEqual(
    importRecords.map((record) => record.name),
    ["import.group_failed", "import.health"]
  );
  for (const record of importRecords) {
    assert.equal(
      record.instrumentationScope?.name,
      "closedloop-desktop-import-health"
    );
  }
});

test("the local success path reports an explicit outcome rather than silence", async () => {
  const { runtime, transport } = await startRelayRuntime();
  const emitted: DesktopImportHealthEventInput[] = [];
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => {
      emitted.push(input);
      runtime.emitImportHealthEvent(input);
    },
    listPendingRevisionSessionIds: () => Promise.resolve([]),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });

  const wrapped = tracker.wrapImporter(
    importerReturning(
      { skipped: false, reactivated: false },
      { skipped: true, reactivated: false }
    )
  );
  await wrapped.importSession(SESSION, HARNESS);
  await wrapped.importSession(SESSION, HARNESS);
  await tracker.flushNow();
  await tracker.flushNow();
  await runtime.shutdown();
  activeRuntime = null;

  assert.deepEqual(emitted, [
    {
      kind: ImportHealthEvent.Pass,
      outcome: ImportOutcome.Imported,
      sessionsIncomplete: 0,
      sessionsPendingRevision: 0,
    },
    {
      kind: ImportHealthEvent.Pass,
      outcome: ImportOutcome.Empty,
      sessionsIncomplete: 0,
      sessionsPendingRevision: 0,
    },
  ]);
  assert.deepEqual(
    decodeRelayImportRecords(transport).map(
      (attributes) => attributes[TelemetryAttribute.ImportOutcome]
    ),
    [ImportOutcome.Imported, ImportOutcome.Empty]
  );
});

test("counters increment only in the branch whose precondition held", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => emitted.push(input),
    listPendingRevisionSessionIds: () => Promise.resolve([]),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });

  const wrapped = tracker.wrapImporter(
    importerReturning(
      { skipped: true, reactivated: false },
      { skipped: false, reactivated: false, failed: true },
      { skipped: false, reactivated: false, incomplete: true }
    )
  );
  await wrapped.importSession(SESSION, HARNESS);
  await wrapped.importSession(SESSION, HARNESS);
  await wrapped.importSession(SESSION, HARNESS);
  await tracker.flushNow();

  assert.deepEqual(emitted, [
    {
      kind: ImportHealthEvent.Pass,
      outcome: ImportOutcome.Imported,
      sessionsIncomplete: 1,
      sessionsPendingRevision: 0,
    },
  ]);
  tracker.dispose();
});

test("an unrecognized write-core label degrades to the closed set's unknown bucket", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => emitted.push(input),
    listPendingRevisionSessionIds: () => Promise.resolve([]),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });

  const wrapped = tracker.wrapImporter(
    importerReturning({
      skipped: false,
      reactivated: false,
      incomplete: true,
      failedGroups: ["a_group_the_contract_has_not_learned_yet"],
    })
  );
  await wrapped.importSession(SESSION, HARNESS);
  await tracker.flushNow();

  assert.deepEqual(
    emitted.filter((input) => input.kind === ImportHealthEvent.GroupFailed),
    [
      {
        kind: ImportHealthEvent.GroupFailed,
        groupLabel: ImportGroupLabel.Unknown,
        count: 1,
      },
    ]
  );
  tracker.dispose();
});

test("a throwing sentinel sample or emit seam never reaches the import pipeline", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  const logged: string[] = [];
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => {
      emitted.push(input);
      if (input.kind === ImportHealthEvent.GroupFailed) {
        throw new Error("emit seam exploded");
      }
    },
    listPendingRevisionSessionIds: () =>
      Promise.reject(new Error("sentinel sample exploded")),
    log: (message) => logged.push(message),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });

  const wrapped = tracker.wrapImporter(
    importerReturning({
      skipped: false,
      reactivated: false,
      incomplete: true,
      failedGroups: [ImportGroupLabel.Events],
    })
  );

  const result = await wrapped.importSession(SESSION, HARNESS);
  assert.deepEqual(result, {
    skipped: false,
    reactivated: false,
    incomplete: true,
    failedGroups: [ImportGroupLabel.Events],
  });

  await assert.doesNotReject(() => tracker.flushNow());
  assert.deepEqual(emitted, [
    {
      kind: ImportHealthEvent.GroupFailed,
      groupLabel: ImportGroupLabel.Events,
      count: 1,
    },
    {
      kind: ImportHealthEvent.Pass,
      outcome: ImportOutcome.Error,
      sessionsIncomplete: 1,
    },
  ]);
  assert.equal(logged.length, 1);

  tracker.dispose();
});

test("a result arriving after dispose neither emits nor restarts sampling", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  let sampleCalls = 0;
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => emitted.push(input),
    listPendingRevisionSessionIds: () => {
      sampleCalls++;
      return Promise.resolve(["stuck-1"]);
    },
    tickMs: NO_AUTOMATIC_TICK_MS,
  });

  let releaseLateImport: (() => void) | undefined;
  const lateImport = new Promise<void>((resolve) => {
    releaseLateImport = resolve;
  });
  const wrapped = tracker.wrapImporter({
    importSession: async () => {
      await lateImport;
      return {
        skipped: false,
        reactivated: false,
        incomplete: true,
        failedGroups: [ImportGroupLabel.Events],
      };
    },
  });
  const pending = wrapped.importSession(SESSION, HARNESS);

  tracker.dispose();
  releaseLateImport?.();
  await pending;

  await tracker.flushNow();
  assert.deepEqual(emitted, []);
  assert.equal(sampleCalls, 1);
});

test("installImportHealthTracking drains the tally on shutdown", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  const installed = installImportHealthTracking({
    emitImportHealth: (input) => emitted.push(input),
    database: {
      importer: importerReturning({
        skipped: false,
        reactivated: false,
        incomplete: true,
        failedGroups: [ImportGroupLabel.Events],
      }),
      listImportPendingSessionIds: () => Promise.resolve([]),
    },
    log: () => undefined,
  });

  await installed.importer.importSession(SESSION, HARNESS);
  await installed.shutdown();

  assert.deepEqual(emitted, [
    {
      kind: ImportHealthEvent.GroupFailed,
      groupLabel: ImportGroupLabel.Events,
      count: 1,
    },
    {
      kind: ImportHealthEvent.Pass,
      outcome: ImportOutcome.Imported,
      sessionsIncomplete: 1,
      sessionsPendingRevision: 0,
    },
  ]);
});

test("installImportHealthTracking is inert without a telemetry seam", async () => {
  let sampleCalls = 0;
  const importer = importerReturning({
    skipped: false,
    reactivated: false,
    incomplete: true,
    failedGroups: [ImportGroupLabel.Events],
  });
  const installed = installImportHealthTracking({
    database: {
      importer,
      listImportPendingSessionIds: () => {
        sampleCalls++;
        return Promise.resolve(["stuck-1"]);
      },
    },
    log: () => undefined,
  });

  assert.equal(installed.importer, importer);
  await installed.importer.importSession(SESSION, HARNESS);
  await installed.shutdown();
  assert.equal(sampleCalls, 0);
});

test("import.group_label is a closed set matching the write-core call sites exactly", () => {
  assert.deepEqual(Object.values(ImportGroupLabel), EXPECTED_GROUP_LABELS);

  const sourceFile = parseTypeScriptFile(WRITE_CORE_PATH);
  const callSiteLabels = new Set<string>();
  forEachNode(sourceFile, (node) => {
    if (!(ts.isCallExpression(node) && ts.isIdentifier(node.expression))) {
      return;
    }
    if (!LABEL_CALLEE_NAMES.has(node.expression.text)) {
      return;
    }
    const [firstArgument] = node.arguments;
    if (firstArgument && ts.isStringLiteral(firstArgument)) {
      callSiteLabels.add(firstArgument.text);
    }
  });

  assert.deepEqual(
    [...callSiteLabels].sort(),
    EXPECTED_GROUP_LABELS.filter(
      (label) =>
        label !== ImportGroupLabel.Unknown && !RETIRED_GROUP_LABELS.has(label)
    ).sort()
  );
});

test("wrapping a db-host-style proxy importer invokes no stray op path", async () => {
  const invoked: string[] = [];
  const buildProxy = (path: string): ((...a: unknown[]) => unknown) =>
    new Proxy((() => undefined) as (...a: unknown[]) => unknown, {
      get: (_t, prop) =>
        typeof prop === "string"
          ? buildProxy(path === "" ? prop : `${path}.${prop}`)
          : undefined,
      apply: () => {
        invoked.push(path);
        return path.endsWith("importSession")
          ? Promise.resolve({ skipped: true, reactivated: false })
          : Promise.resolve(true);
      },
    });

  const tracker = createImportHealthTracker({
    emitImportHealth: () => undefined,
    listPendingRevisionSessionIds: () => Promise.resolve([]),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });

  const wrapped = tracker.wrapImporter(
    buildProxy("importer") as unknown as Importer
  );
  assert.deepEqual(invoked, []);

  await wrapped.importSession(SESSION, HARNESS);
  await wrapped.cancelInFlightWrite?.("session-1", new Error("evicted"));

  assert.deepEqual(invoked, [
    "importer.importSession",
    "importer.cancelInFlightWrite",
  ]);
  tracker.dispose();
});

test("the decorator forwards cancelInFlightWrite verbatim, reason included", async () => {
  const calls: Array<{ sessionId: string; reason?: Error }> = [];
  const tracker = createImportHealthTracker({
    emitImportHealth: () => undefined,
    listPendingRevisionSessionIds: () => Promise.resolve([]),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });
  const wrapped = tracker.wrapImporter({
    importSession: () => Promise.resolve({ skipped: true, reactivated: false }),
    cancelInFlightWrite: (sessionId: string, reason?: Error) => {
      calls.push({ sessionId, reason });
      return Promise.resolve(WriteQueueCancelOutcome.Running);
    },
  });

  const reason = new Error("import exceeded its bound");
  const evicted = await wrapped.cancelInFlightWrite?.("session-1", reason);

  assert.deepEqual(calls, [{ sessionId: "session-1", reason }]);
  assert.equal(evicted, WriteQueueCancelOutcome.Running);

  const bare = tracker.wrapImporter({
    importSession: () => Promise.resolve({ skipped: true, reactivated: false }),
  });
  assert.equal(bare.cancelInFlightWrite, undefined);
  tracker.dispose();
});

const QUEUED_PROBE: WriteDispatchProbe = {
  state: WriteDispatchState.Queued,
  taskSeq: 17,
};

test("ISS-7256: the decorator forwards hasUndispatchedWrite — the manager sees only this wrapper", async () => {
  const asked: string[] = [];
  const tracker = createImportHealthTracker({
    emitImportHealth: () => undefined,
    listPendingRevisionSessionIds: () => Promise.resolve([]),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });
  const wrapped = tracker.wrapImporter({
    importSession: () => Promise.resolve({ skipped: true, reactivated: false }),
    hasUndispatchedWrite: (sessionId: string) => {
      asked.push(sessionId);
      return Promise.resolve(QUEUED_PROBE);
    },
  });

  const waiting = await wrapped.hasUndispatchedWrite?.("session-1");

  assert.deepEqual(asked, ["session-1"]);
  assert.deepEqual(
    waiting,
    QUEUED_PROBE,
    "the PROBE is forwarded whole — a decorator that collapsed it to a boolean would drop the taskSeq the re-arm's staleness check needs"
  );

  const bare = tracker.wrapImporter({
    importSession: () => Promise.resolve({ skipped: true, reactivated: false }),
  });
  assert.equal(bare.hasUndispatchedWrite, undefined);
  tracker.dispose();
});

test("shutdown completes even when the sentinel read never resolves", {
  timeout: 15_000,
}, async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  let sawSampleCall = false;
  const installed = installImportHealthTracking({
    emitImportHealth: (input) => emitted.push(input),
    database: {
      importer: importerReturning({
        skipped: false,
        reactivated: false,
        incomplete: true,
        failedGroups: [ImportGroupLabel.Events],
      }),
      listImportPendingSessionIds: () => {
        sawSampleCall = true;
        return new Promise<string[]>(() => undefined);
      },
    },
    log: () => undefined,
  });

  await installed.importer.importSession(SESSION, HARNESS);
  await installed.shutdown();

  assert.equal(sawSampleCall, true);
  assert.deepEqual(emitted, [
    {
      kind: ImportHealthEvent.GroupFailed,
      groupLabel: ImportGroupLabel.Events,
      count: 1,
    },
  ]);
});

test("ISS-8600: the three occurrence records ship exactly import.event and harness.name", async () => {
  const { runtime, transport } = await startRelayRuntime();
  const tracker = createImportHealthTracker({
    emitImportHealth: (input: DesktopImportHealthEventInput) =>
      runtime.emitImportHealthEvent(input),
    listPendingRevisionSessionIds: stablePendingIds(),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });

  tracker.noteWatchLost(TelemetryHarnessName.Copilot);
  tracker.noteMaterializeOutcome(
    TelemetryHarnessName.Cursor,
    ImportHealthEvent.MaterializeFailed
  );
  tracker.noteMaterializeOutcome(
    TelemetryHarnessName.OpenCode,
    ImportHealthEvent.MaterializeTimedOut
  );

  await runtime.shutdown();
  activeRuntime = null;

  const records = decodeRelayImportRecords(transport);
  for (const kind of [
    ImportHealthEvent.WatchLost,
    ImportHealthEvent.MaterializeFailed,
    ImportHealthEvent.MaterializeTimedOut,
  ]) {
    const attributes = records.find(
      (candidate) => candidate[TelemetryAttribute.ImportEvent] === kind
    );
    assert.ok(attributes, `${kind} must reach the relay`);
    assert.deepEqual(
      Object.keys(attributes).sort(),
      [
        TelemetryAttribute.ImportEvent,
        TelemetryAttribute.HarnessName,
        TelemetryEmitMetadataKey.SchemaName,
      ].sort(),
      `${kind} must carry exactly import.event and harness.name`
    );
  }

  const occurrences: string[] = [
    ImportHealthEvent.WatchLost,
    ImportHealthEvent.MaterializeFailed,
    ImportHealthEvent.MaterializeTimedOut,
  ];
  assert.deepEqual(
    records
      .filter((attributes) =>
        occurrences.includes(String(attributes[TelemetryAttribute.ImportEvent]))
      )
      .map((attributes) => [
        attributes[TelemetryAttribute.ImportEvent],
        attributes[TelemetryAttribute.HarnessName],
      ]),
    [
      [ImportHealthEvent.WatchLost, TelemetryHarnessName.Copilot],
      [ImportHealthEvent.MaterializeFailed, TelemetryHarnessName.Cursor],
      [ImportHealthEvent.MaterializeTimedOut, TelemetryHarnessName.OpenCode],
    ]
  );
});

test("ISS-8600: occurrence reports after dispose, from an unknown harness, or into a throwing seam are all swallowed", () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  const logged: string[] = [];
  let throwOnEmit = false;
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => {
      if (throwOnEmit) {
        throw new Error("relay dispatch failed");
      }
      emitted.push(input);
    },
    listPendingRevisionSessionIds: stablePendingIds(),
    tickMs: NO_AUTOMATIC_TICK_MS,
    log: (message) => logged.push(message),
  });

  tracker.noteWatchLost("aider");
  assert.deepEqual(emitted, [], "an unknown harness must emit nothing");
  assert.deepEqual(
    logged.filter((message) => message.includes("aider")),
    ["import-health watch lost: unknown harness key aider"],
    "an unknown harness key must be named on the local log"
  );

  throwOnEmit = true;
  tracker.noteWatchLost(TelemetryHarnessName.Claude);
  tracker.noteMaterializeOutcome(
    TelemetryHarnessName.OpenCode,
    ImportHealthEvent.MaterializeFailed
  );
  throwOnEmit = false;

  tracker.dispose();
  tracker.noteWatchLost(TelemetryHarnessName.Claude);
  tracker.noteMaterializeOutcome(
    TelemetryHarnessName.OpenCode,
    ImportHealthEvent.MaterializeTimedOut
  );
  assert.deepEqual(
    emitted,
    [],
    "a report after dispose must not resurrect a torn-down window"
  );
});
