import assert from "node:assert/strict";
import {
  ImportHealthEvent,
  ImportIngestFailure,
  ImportOutcome,
  ImportParseDegradedSite,
} from "@closedloop-ai/telemetry-contract/app";
import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";
import { metrics, trace } from "@opentelemetry/api";
import { logs } from "@opentelemetry/api-logs";
import type { NormalizedParseQuality } from "@repo/lib/harness/parse-quality";
import { afterEach, test } from "vitest";
import { parseDegradedSite } from "../src/main/collectors/engine/collector-ingest-failure.js";
import {
  type PassParseOptions,
  parseSourceForPass,
} from "../src/main/collectors/engine/collector-manager-source-parse.js";
import { HistoricalParseWorkerLimits } from "../src/main/collectors/engine/historical-parse-worker-limits-and-clamping.js";
import { clampSessionsForWorkerResponse } from "../src/main/collectors/engine/historical-parse-worker-response-budget.js";
import type {
  HarnessCollector,
  NormalizedSession,
} from "../src/main/collectors/types.js";
import type { DesktopOtelRuntime } from "../src/main/telemetry/app-otel-runtime.js";
import type { DesktopImportHealthEventInput } from "../src/main/telemetry/app-otel-runtime-import-health.js";
import {
  createImportHealthTracker,
  installImportHealthTracking,
} from "../src/main/telemetry/import-health-telemetry.js";
import { SourceTimeoutStage } from "../src/shared/ingest-quarantine-contract.js";
import {
  decodeRelayImportRecords,
  HARNESS,
  importerReturning,
  NO_AUTOMATIC_TICK_MS,
  type StubTransport,
  startRelayRuntime,
} from "./helpers/import-health-fixtures.js";
import { makeSession as makeNormalizedSession } from "./normalized-session-test-utils.js";

let activeRuntime: DesktopOtelRuntime | null = null;

afterEach(async () => {
  await activeRuntime?.shutdown();
  activeRuntime = null;
  trace.disable();
  metrics.disable();
  logs.disable();
});

const COLLECTOR = {
  key: "claude",
  cacheName: "claude",
  batch: false,
  listSources: () => [],
  parse: () => Promise.resolve([]),
} as unknown as HarnessCollector;

function parseOptions(overrides: Partial<PassParseOptions>): PassParseOptions {
  return {
    parseSource: () => Promise.resolve([]),
    collector: COLLECTOR,
    source: "/tmp/iss-6336-transcript.jsonl",
    stat: null,
    extraMtime: null,
    cache: undefined,
    quarantine: undefined,
    lowDutyImport: false,
    parseTimeoutMs: null,
    isImportActive: () => true,
    abortInFlightParse: () => undefined,
    log: () => undefined,
    ...overrides,
  };
}

function sessionWith(
  quality: NormalizedParseQuality | undefined,
  identity: Partial<NormalizedSession> = {}
): NormalizedSession {
  return {
    sessionId: "session-1",
    ...identity,
    ...(quality ? { parseQuality: quality } : {}),
  } as unknown as NormalizedSession;
}

function shippedBytesAsText(transport: StubTransport): string {
  return transport.shipments
    .map((shipment) => Buffer.from(shipment.body).toString("latin1"))
    .join("");
}

function ingestFailurePairs(
  emitted: readonly DesktopImportHealthEventInput[]
): [string, number][] {
  const pairs: [string, number][] = [];
  for (const input of emitted) {
    if (input.kind === ImportHealthEvent.IngestFailed) {
      pairs.push([input.reason, input.count]);
    }
  }
  return pairs.sort();
}

test("a source whose parse throws reaches the relay in a zero-session window", async () => {
  const { runtime, transport } = await startRelayRuntime(
    "install_iss6336_parse_threw"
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

  const parsed = await parseSourceForPass(
    parseOptions({
      parseSource: () => Promise.reject(new Error("unparseable transcript")),
      onIngestFailure: installed.noteIngestFailure,
    })
  );

  await installed.shutdown();
  await runtime.shutdown();
  activeRuntime = null;

  assert.equal(parsed.outcome.kind, "threw");
  assert.equal(sampleCalls, 1);

  const records = decodeRelayImportRecords(transport);
  const pass = records.find(
    (record) =>
      record[TelemetryAttribute.ImportEvent] === ImportHealthEvent.Pass
  );
  const ingestFailed = records.find(
    (record) =>
      record[TelemetryAttribute.ImportEvent] === ImportHealthEvent.IngestFailed
  );

  assert.equal(pass?.[TelemetryAttribute.ImportOutcome], ImportOutcome.Empty);
  assert.equal(pass?.[TelemetryAttribute.ImportSessionsIncomplete], 0);
  assert.equal(pass?.[TelemetryAttribute.ImportSessionsPendingRevision], 0);
  assert.equal(
    ingestFailed?.[TelemetryAttribute.ImportIngestFailure],
    ImportIngestFailure.SourceParseThrew
  );
  assert.equal(ingestFailed?.[TelemetryAttribute.ImportIngestFailedCount], 1);
});

test("the quarantine gauge reaches the relay as an explicit zero", async () => {
  const { runtime, transport } = await startRelayRuntime(
    "install_iss6336_gauge_zero"
  );
  activeRuntime = runtime;

  let gaugeReads = 0;
  const installed = installImportHealthTracking({
    emitImportHealth: (input) => runtime.emitImportHealthEvent(input),
    database: {
      importer: importerReturning(),
      listImportPendingSessionIds: () => Promise.resolve([]),
    },
    readQuarantinedCounts: () => {
      gaugeReads++;
      return { [SourceTimeoutStage.Parse]: 0, [SourceTimeoutStage.Import]: 0 };
    },
    log: () => undefined,
  });

  await installed.shutdown();
  await runtime.shutdown();
  activeRuntime = null;

  assert.equal(gaugeReads, 1);

  const records = decodeRelayImportRecords(transport);
  const pass = records.find(
    (record) =>
      record[TelemetryAttribute.ImportEvent] === ImportHealthEvent.Pass
  );

  assert.equal(pass?.[TelemetryAttribute.ImportOutcome], ImportOutcome.Empty);
  assert.equal(pass?.[TelemetryAttribute.ImportSourcesQuarantinedParse], 0);
  assert.equal(pass?.[TelemetryAttribute.ImportSourcesQuarantinedImport], 0);
  assert.ok(
    TelemetryAttribute.ImportSourcesQuarantinedParse in (pass ?? {}),
    "the parse gauge must be PRESENT at zero, not omitted"
  );
  assert.ok(
    TelemetryAttribute.ImportSourcesQuarantinedImport in (pass ?? {}),
    "the import gauge must be PRESENT at zero, not omitted"
  );
});

test("the quarantine gauge reports the level per stage, not an occurrence count", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  let level = { [SourceTimeoutStage.Parse]: 2, [SourceTimeoutStage.Import]: 1 };
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => emitted.push(input),
    listPendingRevisionSessionIds: () => Promise.resolve([]),
    readQuarantinedCounts: () => level,
    tickMs: NO_AUTOMATIC_TICK_MS,
  });

  await tracker.flushNow();
  await tracker.flushNow();
  level = { [SourceTimeoutStage.Parse]: 0, [SourceTimeoutStage.Import]: 1 };
  await tracker.flushNow();

  assert.deepEqual(
    emitted.map((input) =>
      input.kind === ImportHealthEvent.Pass ? input.quarantinedByStage : null
    ),
    [
      { parse: 2, import: 1 },
      { parse: 2, import: 1 },
      { parse: 0, import: 1 },
    ]
  );
  tracker.dispose();
});

test("a window that could not be summarized omits the gauge rather than zeroing it", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => emitted.push(input),
    listPendingRevisionSessionIds: () =>
      Promise.reject(new Error("db host is gone")),
    readQuarantinedCounts: () => ({
      [SourceTimeoutStage.Parse]: 4,
      [SourceTimeoutStage.Import]: 0,
    }),
    log: () => undefined,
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
  tracker.dispose();
});

test("a parse that times out is counted; one a restart superseded is not", async () => {
  const neverSettles = (_source: string, onDispatch: () => void) => {
    onDispatch();
    return new Promise<NormalizedSession[]>(() => undefined);
  };
  const boundedRun = async (
    isImportActive: () => boolean
  ): Promise<{ kind: string; reasons: string[] }> => {
    const reasons: string[] = [];
    const parsed = await parseSourceForPass(
      parseOptions({
        parseSource: neverSettles,
        lowDutyImport: true,
        parseTimeoutMs: 1,
        isImportActive,
        onIngestFailure: (reason) => reasons.push(reason),
      })
    );
    return { kind: parsed.outcome.kind, reasons };
  };

  const timedOut = await boundedRun(() => true);
  assert.equal(timedOut.kind, "timedOut");
  assert.deepEqual(timedOut.reasons, [ImportIngestFailure.SourceParseTimedOut]);

  const superseded = await boundedRun(() => false);
  assert.equal(superseded.kind, "superseded");
  assert.deepEqual(superseded.reasons, []);
});

test("parseQuality buckets each session exactly once, and a clean parse not at all", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => emitted.push(input),
    listPendingRevisionSessionIds: () => Promise.resolve([]),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });
  const wrapped = tracker.wrapImporter(importerReturning());

  await wrapped.importSession(sessionWith(undefined), HARNESS);
  await wrapped.importSession(
    sessionWith({
      totalLines: 10,
      malformedLines: 0,
      truncatedFinalLine: false,
    }),
    HARNESS
  );
  await wrapped.importSession(
    sessionWith({
      totalLines: 10,
      malformedLines: 1,
      truncatedFinalLine: true,
    }),
    HARNESS
  );
  await wrapped.importSession(
    sessionWith(
      { totalLines: 10, malformedLines: 3, truncatedFinalLine: false },
      { sessionId: "partly-degraded" }
    ),
    HARNESS
  );
  await wrapped.importSession(
    sessionWith(
      { totalLines: 4, malformedLines: 4, truncatedFinalLine: false },
      { sessionId: "all-lines-lost" }
    ),
    HARNESS
  );
  await wrapped.importSession(
    sessionWith(
      { totalLines: 3, malformedLines: 3, truncatedFinalLine: true },
      { sessionId: "fully-unreadable" }
    ),
    HARNESS
  );
  await wrapped.importSession(
    sessionWith(
      {
        totalLines: 6,
        malformedLines: 4,
        truncatedFinalLine: true,
        childTruncatedFinalLines: 2,
      },
      { sessionId: "fully-unreadable-across-files" }
    ),
    HARNESS
  );
  await wrapped.importSession(
    sessionWith(
      {
        totalLines: 10,
        malformedLines: 0,
        truncatedFinalLine: false,
        unknownRecords: 7,
      },
      { sessionId: "unrouted-records" }
    ),
    HARNESS
  );
  await tracker.flushNow();

  assert.deepEqual(
    ingestFailurePairs(emitted),
    (
      [
        [ImportIngestFailure.SessionParseDegraded, 1],
        [ImportIngestFailure.SessionParseUnreadable, 3],
        [ImportIngestFailure.SessionRecordsUnrouted, 1],
      ] as [string, number][]
    ).sort()
  );
  tracker.dispose();
});

test("a standing parse defect counts once per window, not once per import", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => emitted.push(input),
    listPendingRevisionSessionIds: () => Promise.resolve([]),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });
  const wrapped = tracker.wrapImporter(importerReturning());
  const degraded = (sessionId: string): NormalizedSession =>
    sessionWith(
      { totalLines: 10, malformedLines: 3, truncatedFinalLine: false },
      { sessionId }
    );

  await wrapped.importSession(degraded("live-session"), HARNESS);
  await wrapped.importSession(degraded("live-session"), HARNESS);
  await wrapped.importSession(degraded("live-session"), HARNESS);
  await wrapped.importSession(degraded("other-session"), HARNESS);
  await tracker.flushNow();

  assert.deepEqual(ingestFailurePairs(emitted), [
    [ImportIngestFailure.SessionParseDegraded, 2],
  ]);

  await wrapped.importSession(degraded("live-session"), HARNESS);
  await tracker.flushNow();
  assert.deepEqual(ingestFailurePairs(emitted.slice(1)), [
    [ImportIngestFailure.SessionParseDegraded, 1],
  ]);
  tracker.dispose();
});

test("ISS-5822: a worker-clamped session is counted, and an intact one is not", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => emitted.push(input),
    listPendingRevisionSessionIds: () => Promise.resolve([]),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });
  const wrapped = tracker.wrapImporter(importerReturning());

  const { sessions } = clampSessionsForWorkerResponse([
    {
      ...makeNormalizedSession({ sessionId: "clamped" }),
      teams: new Array(
        HistoricalParseWorkerLimits.maxSessionArrayItems + 1
      ).fill("team"),
    },
    makeNormalizedSession({ sessionId: "intact" }),
  ]);
  const [clamped, intact] = sessions;
  assert.equal(
    clamped.payloadClamped,
    true,
    "fixture guard: the clamp must actually have fired for this to mean anything"
  );

  await wrapped.importSession(intact, HARNESS);
  await wrapped.importSession(clamped, HARNESS);
  await tracker.flushNow();

  assert.deepEqual(ingestFailurePairs(emitted), [
    [ImportIngestFailure.SessionPayloadClamped, 1],
  ]);
  tracker.dispose();
});

test("ISS-5822: a clamp and a parse defect on one session count once each", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => emitted.push(input),
    listPendingRevisionSessionIds: () => Promise.resolve([]),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });
  const wrapped = tracker.wrapImporter(importerReturning());

  await wrapped.importSession(
    {
      ...sessionWith(
        { totalLines: 10, malformedLines: 3, truncatedFinalLine: false },
        { sessionId: "degraded-and-clamped" }
      ),
      payloadClamped: true,
    },
    HARNESS
  );
  await tracker.flushNow();

  assert.deepEqual(
    ingestFailurePairs(emitted),
    (
      [
        [ImportIngestFailure.SessionParseDegraded, 1],
        [ImportIngestFailure.SessionPayloadClamped, 1],
      ] as [string, number][]
    ).sort()
  );
  tracker.dispose();
});

test("ISS-5822: a session that gains a SECOND degradation mid-window counts both", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => emitted.push(input),
    listPendingRevisionSessionIds: () => Promise.resolve([]),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });
  const wrapped = tracker.wrapImporter(importerReturning());
  const offer = (payloadClamped: boolean): NormalizedSession => ({
    ...sessionWith(
      { totalLines: 10, malformedLines: 3, truncatedFinalLine: false },
      { sessionId: "live-session" }
    ),
    ...(payloadClamped ? { payloadClamped: true } : {}),
  });

  await wrapped.importSession(offer(false), HARNESS);
  await wrapped.importSession(offer(false), HARNESS);
  await wrapped.importSession(offer(true), HARNESS);
  await wrapped.importSession(offer(true), HARNESS);
  await tracker.flushNow();

  assert.deepEqual(
    ingestFailurePairs(emitted),
    (
      [
        [ImportIngestFailure.SessionParseDegraded, 1],
        [ImportIngestFailure.SessionPayloadClamped, 1],
      ] as [string, number][]
    ).sort()
  );
  tracker.dispose();
});

test("ISS-5822: per-reason dedupe still clears on the window boundary", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => emitted.push(input),
    listPendingRevisionSessionIds: () => Promise.resolve([]),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });
  const wrapped = tracker.wrapImporter(importerReturning());
  const clamped: NormalizedSession = {
    ...sessionWith(undefined, { sessionId: "standing-clamp" }),
    payloadClamped: true,
  };

  await wrapped.importSession(clamped, HARNESS);
  await wrapped.importSession(clamped, HARNESS);
  await tracker.flushNow();
  assert.deepEqual(ingestFailurePairs(emitted), [
    [ImportIngestFailure.SessionPayloadClamped, 1],
  ]);

  await wrapped.importSession(clamped, HARNESS);
  await tracker.flushNow();
  assert.deepEqual(ingestFailurePairs(emitted.slice(1)), [
    [ImportIngestFailure.SessionPayloadClamped, 1],
  ]);
  tracker.dispose();
});

test("a parse rejected by a collector restart is not an ingest failure", async () => {
  const rejectedRun = async (
    isImportActive: () => boolean
  ): Promise<{ kind: string; reasons: ImportIngestFailure[] }> => {
    const reasons: ImportIngestFailure[] = [];
    const parsed = await parseSourceForPass(
      parseOptions({
        parseSource: () =>
          Promise.reject(new Error("historical parse worker stopped")),
        isImportActive,
        onIngestFailure: (reason) => reasons.push(reason),
      })
    );
    return { kind: parsed.outcome.kind, reasons };
  };

  const superseded = await rejectedRun(() => false);
  assert.equal(superseded.kind, "threw");
  assert.deepEqual(superseded.reasons, []);

  const live = await rejectedRun(() => true);
  assert.equal(live.kind, "threw");
  assert.deepEqual(live.reasons, [ImportIngestFailure.SourceParseThrew]);
});

test("no transcript content, session name, or path rides the wire", async () => {
  const { runtime, transport } = await startRelayRuntime("install_iss6336_pii");
  activeRuntime = runtime;

  const installed = installImportHealthTracking({
    emitImportHealth: (input) => runtime.emitImportHealthEvent(input),
    database: {
      importer: importerReturning(),
      listImportPendingSessionIds: () => Promise.resolve([]),
    },
    log: () => undefined,
  });

  const secretPath =
    "/Users/jane.doe/acme-payments/.claude/zzsecretpathzz.jsonl";
  const secretSessionId = "zzsecretsessionidzz";
  const secretName = "zzsecretnamezz";
  const secretCwd = "/Users/jane.doe/acme-payments/zzsecretcwdzz";

  await parseSourceForPass(
    parseOptions({
      source: secretPath,
      parseSource: () => Promise.reject(new Error(`cannot read ${secretPath}`)),
      onIngestFailure: installed.noteIngestFailure,
    })
  );
  await installed.importer.importSession(
    sessionWith(
      { totalLines: 10, malformedLines: 3, truncatedFinalLine: false },
      { sessionId: secretSessionId, name: secretName, cwd: secretCwd }
    ),
    HARNESS
  );

  await installed.shutdown();
  await runtime.shutdown();
  activeRuntime = null;

  const records = decodeRelayImportRecords(transport);
  const reasons = records
    .filter(
      (record) =>
        record[TelemetryAttribute.ImportEvent] ===
        ImportHealthEvent.IngestFailed
    )
    .map((record) => record[TelemetryAttribute.ImportIngestFailure])
    .sort();

  assert.deepEqual(
    reasons,
    [
      ImportIngestFailure.SessionParseDegraded,
      ImportIngestFailure.SourceParseThrew,
    ].sort()
  );

  const wire = shippedBytesAsText(transport);
  for (const secret of [
    secretPath,
    secretSessionId,
    secretName,
    secretCwd,
    "jane.doe",
    "acme-payments",
  ]) {
    assert.equal(
      wire.includes(secret),
      false,
      `serialized payload leaked ${secret}`
    );
  }
});

test("ISS-12036: a degraded session names which folded file lost the lines", () => {
  const cases: [string, NormalizedParseQuality, unknown][] = [
    [
      "the session's own transcript",
      { totalLines: 10, malformedLines: 2, truncatedFinalLine: false },
      ImportParseDegradedSite.MainTranscript,
    ],
    [
      "a folded child only",
      {
        totalLines: 10,
        malformedLines: 2,
        truncatedFinalLine: false,
        foldedChildMalformedLines: 2,
      },
      ImportParseDegradedSite.FoldedChild,
    ],
    [
      "a folded descendant only",
      {
        totalLines: 10,
        malformedLines: 2,
        truncatedFinalLine: false,
        foldedDescendantMalformedLines: 2,
      },
      ImportParseDegradedSite.FoldedDescendant,
    ],
    [
      "the session and a descendant both",
      {
        totalLines: 10,
        malformedLines: 3,
        truncatedFinalLine: false,
        foldedDescendantMalformedLines: 2,
      },
      ImportParseDegradedSite.Multiple,
    ],
    [
      "a benign trailing truncation and nothing else",
      { totalLines: 10, malformedLines: 1, truncatedFinalLine: true },
      undefined,
    ],
    [
      "shares that exceed the total they are shares of",
      {
        totalLines: 10,
        malformedLines: 1,
        truncatedFinalLine: false,
        foldedChildMalformedLines: 5,
      },
      undefined,
    ],
  ];

  assert.deepEqual(
    cases.map(([name, quality]) => [name, parseDegradedSite(quality)]),
    cases.map(([name, , expected]) => [name, expected])
  );
  assert.equal(parseDegradedSite(undefined), undefined);
});

test("ISS-12036: the fold site rides the ingest-failure record, per site", async () => {
  const emitted: DesktopImportHealthEventInput[] = [];
  const tracker = createImportHealthTracker({
    emitImportHealth: (input) => emitted.push(input),
    listPendingRevisionSessionIds: () => Promise.resolve([]),
    tickMs: NO_AUTOMATIC_TICK_MS,
  });
  const wrapped = tracker.wrapImporter(importerReturning());

  await wrapped.importSession(
    sessionWith(
      { totalLines: 10, malformedLines: 2, truncatedFinalLine: false },
      { sessionId: "own-transcript" }
    ),
    HARNESS
  );
  await wrapped.importSession(
    sessionWith(
      {
        totalLines: 10,
        malformedLines: 2,
        truncatedFinalLine: false,
        foldedChildMalformedLines: 2,
      },
      { sessionId: "folded-journal" }
    ),
    HARNESS
  );
  await wrapped.importSession(
    sessionWith(
      {
        totalLines: 10,
        malformedLines: 0,
        truncatedFinalLine: false,
        unknownRecords: 4,
      },
      { sessionId: "unrouted" }
    ),
    HARNESS
  );
  await tracker.flushNow();

  const rows: [string, number, string | undefined][] = [];
  for (const input of emitted) {
    if (input.kind === ImportHealthEvent.IngestFailed) {
      rows.push([input.reason, input.count, input.degradedSite]);
    }
  }
  assert.deepEqual(
    rows.sort(),
    [
      [
        ImportIngestFailure.SessionParseDegraded,
        1,
        ImportParseDegradedSite.FoldedChild,
      ],
      [
        ImportIngestFailure.SessionParseDegraded,
        1,
        ImportParseDegradedSite.MainTranscript,
      ],
      [ImportIngestFailure.SessionRecordsUnrouted, 1, undefined],
    ].sort() as [string, number, string | undefined][]
  );
  tracker.dispose();
});
