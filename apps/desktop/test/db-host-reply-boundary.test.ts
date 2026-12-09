import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "vitest";
import {
  buildSessionPresenceProbe,
  decideHydrationAbsence,
  HydrationAbsenceVerdict,
  probeSessionPresence,
} from "../src/main/agent-sync/agent-session-hydration-absence.js";
import { MAX_OBSERVED_TOP_IDS } from "../src/main/agent-sync/agent-session-sync-backoff-policy.js";
import type {
  PersistedSyncState,
  SessionOutboxEngineState,
} from "../src/main/agent-sync/agent-session-sync-source.js";
import { buildAgentSessionSyncSourceKey } from "../src/main/agent-sync/agent-session-sync-source.js";
import { readPersistedSyncState } from "../src/main/agent-sync/persisted-sync-state-reply-boundary.js";
import {
  OutboxResumeOutcome,
  resumeSessionOutboxEngineState,
} from "../src/main/agent-sync/session-outbox-engine-state.js";
import {
  readPendingSessionOutboxEngineState,
  readSessionPresenceIds,
} from "../src/main/agent-sync/sync-source-reply-boundary.js";
import {
  DB_HOST_REPLY_REJECTED_CATEGORY,
  DB_HOST_REPLY_REJECTION_THROTTLE_MS,
  resetDbHostReplyRejectionThrottle,
} from "../src/main/telemetry/db-host-reply-rejection.js";
import { Observability } from "../src/main/telemetry/observability.js";
import type { TelemetryEventPayload } from "../src/main/telemetry/telemetry-protocol.js";
import { DbHostRejectedReplyOp } from "../src/main/telemetry/telemetry-protocol.js";
import { OutboxStatus } from "../src/shared/sync-lane-contract.js";
import {
  flushAgentSessionSync,
  makeServiceWithIdentity,
} from "./agent-session-sync-service-fixtures.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";
import { nodeTestTimers } from "./support/node-test-fake-timers.js";

function captureTelemetry(sink: TelemetryEventPayload[]): () => void {
  const original = Observability.getTelemetryEmitter;
  Observability.getTelemetryEmitter = () => ({
    emit: (event: TelemetryEventPayload) => {
      sink.push(event);
    },
  });
  return () => {
    Observability.getTelemetryEmitter = original;
  };
}

let restoreTelemetry: (() => void) | null = null;
afterEach(() => {
  restoreTelemetry?.();
  restoreTelemetry = null;
});

beforeEach(() => {
  resetDbHostReplyRejectionThrottle();
});

afterEach(() => {
  nodeTestTimers.reset();
});

function armTelemetry(): TelemetryEventPayload[] {
  const sink: TelemetryEventPayload[] = [];
  restoreTelemetry = captureTelemetry(sink);
  return sink;
}

const NO_PROBE_FAILURE = /exposes no/;

const LIVE_SOURCE_STATE = () => true;

const FAILED_RETRY_READ = /failed to load pending outbox retry state/;

function rejectedOps(sink: TelemetryEventPayload[]): unknown[] {
  return sink
    .filter((event) => event.category === DB_HOST_REPLY_REJECTED_CATEGORY)
    .map((event) => event.diagnostics?.dbHostReplyRejected?.op);
}

const PRESENT_IDS = ["session-alpha", "session-beta"];

test("presence ids: a real id list survives the boundary, including through a structured clone", () => {
  const sink = armTelemetry();
  assert.deepEqual(readSessionPresenceIds(PRESENT_IDS), PRESENT_IDS);
  assert.deepEqual(
    readSessionPresenceIds(structuredClone(PRESENT_IDS)),
    PRESENT_IDS
  );
  assert.deepEqual(readSessionPresenceIds([]), []);
  assert.deepEqual(rejectedOps(sink), [], "no rejection for well-formed input");
});

test("presence ids: every unreadable reply degrades to ABSENCE-NOT-ESTABLISHED, never to an empty present-set", () => {
  const sink = armTelemetry();
  const malformed: readonly unknown[] = [
    null,
    42,
    0,
    "session-alpha",
    "",
    true,
    false,
    {},
    { ids: ["session-alpha"] },
    [1, 2, 3],
    ["session-alpha", null],
    ["session-alpha", 7],
    [["session-alpha"]],
    new Set(PRESENT_IDS),
    new Map(),
  ];
  for (const value of malformed) {
    resetDbHostReplyRejectionThrottle();
    assert.equal(
      readSessionPresenceIds(value),
      undefined,
      `expected ${JSON.stringify(String(value))} to establish nothing`
    );
  }
  assert.equal(
    rejectedOps(sink).length,
    malformed.length,
    "each rejection is reported once"
  );
  assert.deepEqual(
    new Set(rejectedOps(sink)),
    new Set([DbHostRejectedReplyOp.FindExistingSessionIds]),
    "reported against the op whose reply was refused"
  );
});

test("presence ids: a `null` reply must not dispose of the queued sessions (ISS-8115 regression)", async () => {
  armTelemetry();
  const probe = await probeSessionPresence(() => null);
  assert.equal(probe.ok, false, "a null reply establishes nothing");

  const decision = decideHydrationAbsence(PRESENT_IDS, probe);
  assert.deepEqual(decision.disposableIds, [], "nothing may be disposed of");
  assert.deepEqual(decision.retryIds, PRESENT_IDS, "everything is retried");
  assert.equal(decision.verdict, HydrationAbsenceVerdict.Unverified);
});

test("presence ids: a genuine empty probe still CONFIRMS absence (positive sibling)", async () => {
  armTelemetry();
  const probe = await probeSessionPresence(() => []);
  assert.equal(probe.ok, true);

  const decision = decideHydrationAbsence(PRESENT_IDS, probe);
  assert.deepEqual(decision.disposableIds, PRESENT_IDS);
  assert.deepEqual(decision.retryIds, []);
  assert.equal(decision.verdict, HydrationAbsenceVerdict.ConfirmedAbsent);
});

test("presence ids: a source exposing no probe is not reported as a version-skew fault", async () => {
  const sink = armTelemetry();
  const probe = await probeSessionPresence(
    buildSessionPresenceProbe({}, PRESENT_IDS)
  );
  assert.equal(probe.ok, false);
  assert.match(probe.ok === false ? probe.failure : "", NO_PROBE_FAILURE);
  assert.deepEqual(
    rejectedOps(sink),
    [],
    "a legacy/fake source behaving as designed is not a monitored fault"
  );
});

test("presence ids: a probe that EXISTS and answers `undefined` IS a fault", async () => {
  const sink = armTelemetry();
  const probe = await probeSessionPresence(
    buildSessionPresenceProbe({ findExistingSessionIds: () => undefined }, [])
  );
  assert.equal(probe.ok, false, "still establishes nothing — nothing is lost");
  assert.equal(
    probe.ok === false && NO_PROBE_FAILURE.test(probe.failure),
    false,
    "and it is NOT attributed to a source that exposes no probe"
  );
  assert.deepEqual(
    rejectedOps(sink),
    [DbHostRejectedReplyOp.FindExistingSessionIds],
    "an invoked op answering outside its contract reaches the monitored facet"
  );
});

test("presence ids: the probe builder invokes the delegate as a MEMBER call", async () => {
  armTelemetry();
  const source = {
    ids: PRESENT_IDS,
    findExistingSessionIds(): unknown {
      return this.ids;
    },
  };
  const probe = await probeSessionPresence(
    buildSessionPresenceProbe(source, PRESENT_IDS)
  );
  assert.equal(probe.ok, true);
  assert.deepEqual(probe.ok === true ? probe.presentIds : [], PRESENT_IDS);
});

const CURSOR: PersistedSyncState = {
  observedTopUpdatedAt: "2026-08-24T00:00:00.000Z",
  observedIdsAtTopUpdatedAt: ["session-alpha", "session-beta"],
  deadLetteredIds: ["session-gamma"],
};

test("sync cursor: a real cursor survives the boundary, including through a structured clone", () => {
  const sink = armTelemetry();
  assert.deepEqual(readPersistedSyncState(CURSOR), CURSOR);
  assert.deepEqual(readPersistedSyncState(structuredClone(CURSOR)), CURSOR);
  const fresh: PersistedSyncState = {
    observedTopUpdatedAt: null,
    observedIdsAtTopUpdatedAt: [],
    deadLetteredIds: [],
  };
  assert.deepEqual(readPersistedSyncState(fresh), fresh);
  assert.deepEqual(rejectedOps(sink), []);
});

test("sync cursor: `null` means no cursor and is NOT reported as a fault", () => {
  const sink = armTelemetry();
  assert.equal(readPersistedSyncState(null), null);
  assert.deepEqual(rejectedOps(sink), []);
});

test("sync cursor: `undefined` is NOT `null` — an invoked op answering nothing is a fault", () => {
  const sink = armTelemetry();
  assert.equal(
    readPersistedSyncState(undefined),
    null,
    "still degrades safely"
  );
  assert.deepEqual(
    rejectedOps(sink),
    [DbHostRejectedReplyOp.LoadSyncState],
    "but it is counted, where `null` is not"
  );
});

test("sync cursor: a NEWER peer's extra key rides through — the schema is loose, not strict", () => {
  const sink = armTelemetry();
  const richer = {
    ...CURSOR,
    observedSpanExtentRevision: 3,
    somethingThisBuildHasNeverHeardOf: { nested: true },
  };
  const parsed = readPersistedSyncState(richer);
  assert.notEqual(parsed, null, "an unknown key must not cost the cursor");
  assert.equal(parsed?.observedTopUpdatedAt, CURSOR.observedTopUpdatedAt);
  assert.deepEqual(
    parsed?.observedIdsAtTopUpdatedAt,
    CURSOR.observedIdsAtTopUpdatedAt
  );
  assert.deepEqual(parsed?.deadLetteredIds, CURSOR.deadLetteredIds);
  assert.deepEqual(rejectedOps(sink), [], "an unknown key is not a fault");
});

test("sync cursor: every unreadable cursor degrades to a full backfill, never to a half-trusted watermark", () => {
  const sink = armTelemetry();
  const malformed: readonly unknown[] = [
    42,
    "2026-08-24T00:00:00.000Z",
    true,
    [],
    [CURSOR],
    {},
    { ...CURSOR, observedTopUpdatedAt: 1_756_000_000_000 },
    { ...CURSOR, observedIdsAtTopUpdatedAt: null },
    { ...CURSOR, observedIdsAtTopUpdatedAt: "session-alpha" },
    { ...CURSOR, observedIdsAtTopUpdatedAt: [7] },
    { ...CURSOR, deadLetteredIds: null },
    { ...CURSOR, deadLetteredIds: {} },
    { ...CURSOR, deadLetteredIds: [null] },
    { observedTopUpdatedAt: CURSOR.observedTopUpdatedAt },
    {
      observedIdsAtTopUpdatedAt: [],
      deadLetteredIds: [],
    },
  ];
  for (const value of malformed) {
    resetDbHostReplyRejectionThrottle();
    assert.equal(
      readPersistedSyncState(value),
      null,
      `expected ${JSON.stringify(value)} to degrade to no-cursor`
    );
  }
  assert.equal(rejectedOps(sink).length, malformed.length);
  assert.deepEqual(
    new Set(rejectedOps(sink)),
    new Set([DbHostRejectedReplyOp.LoadSyncState])
  );
});

test("sync cursor: a valid watermark paired with an unreadable observed-id set is refused WHOLE", () => {
  const sink = armTelemetry();
  const halfReadable = {
    observedTopUpdatedAt: "2026-08-24T00:00:00.000Z",
    observedIdsAtTopUpdatedAt: "not-an-array",
    deadLetteredIds: [],
  };
  assert.equal(readPersistedSyncState(halfReadable), null);
  assert.deepEqual(rejectedOps(sink), [DbHostRejectedReplyOp.LoadSyncState]);
});

test("sync cursor: a watermark that is a STRING but not a canonical instant is refused", () => {
  const sink = armTelemetry();
  const nonCanonical: readonly string[] = [
    "zzzz",
    "9999-invalid",
    "",
    "not-a-timestamp",
    "2026-08-24 00:00:00",
  ];
  for (const observedTopUpdatedAt of nonCanonical) {
    resetDbHostReplyRejectionThrottle();
    assert.equal(
      readPersistedSyncState({ ...CURSOR, observedTopUpdatedAt }),
      null,
      `expected ${JSON.stringify(observedTopUpdatedAt)} to degrade to no-cursor`
    );
  }
  assert.equal(rejectedOps(sink).length, nonCanonical.length);

  const clean = armTelemetry();
  for (const observedTopUpdatedAt of [
    "2026-08-24T00:00:00.000Z",
    "2026-08-24T00:00:00Z",
  ]) {
    assert.equal(
      readPersistedSyncState({ ...CURSOR, observedTopUpdatedAt })
        ?.observedTopUpdatedAt,
      observedTopUpdatedAt
    );
  }
  assert.deepEqual(rejectedOps(clean), []);
});

test("sync cursor: an observed-id set past the writer's own cap is refused", () => {
  const sink = armTelemetry();
  const overCap = Array.from(
    { length: MAX_OBSERVED_TOP_IDS + 1 },
    (_, index) => `session-${index}`
  );
  assert.equal(
    readPersistedSyncState({ ...CURSOR, observedIdsAtTopUpdatedAt: overCap }),
    null
  );
  assert.deepEqual(rejectedOps(sink), [DbHostRejectedReplyOp.LoadSyncState]);

  const clean = armTelemetry();
  const atCap = overCap.slice(0, MAX_OBSERVED_TOP_IDS);
  assert.equal(
    readPersistedSyncState({ ...CURSOR, observedIdsAtTopUpdatedAt: atCap })
      ?.observedIdsAtTopUpdatedAt.length,
    MAX_OBSERVED_TOP_IDS
  );
  assert.deepEqual(rejectedOps(clean), []);
});

const RETRY_ROWS: SessionOutboxEngineState[] = [
  {
    id: "session-alpha",
    attemptCount: 3,
    permanentAttemptCount: 0,
    deadLetterRecoveryCount: 0,
    ackOmittedCycleCount: 0,
    nextAttemptAt: "2026-08-24T00:05:00.000Z",
    lastError: "ingestion_failed",
    laneStalledSince: "2026-08-23T23:00:00.000Z",
  },
  {
    id: "session-beta",
    attemptCount: 1,
    permanentAttemptCount: 0,
    deadLetterRecoveryCount: 0,
    ackOmittedCycleCount: 0,
    nextAttemptAt: null,
    lastError: null,
    laneStalledSince: null,
  },
];

test("retry state: legacy and current telemetry op names share the same wire value", () => {
  assert.equal(
    DbHostRejectedReplyOp.LoadPendingOutboxRetryState,
    DbHostRejectedReplyOp.LoadPendingSessionOutboxEngineState
  );
});

test("retry state: real rows survive the boundary, including through a structured clone", () => {
  const sink = armTelemetry();
  assert.deepEqual(readPendingSessionOutboxEngineState(RETRY_ROWS), RETRY_ROWS);
  assert.deepEqual(
    readPendingSessionOutboxEngineState(structuredClone(RETRY_ROWS)),
    RETRY_ROWS
  );
  assert.deepEqual(readPendingSessionOutboxEngineState([]), []);
  assert.deepEqual(rejectedOps(sink), []);
});

test("retry state: dead-lettered row status survives the boundary", () => {
  const sink = armTelemetry();
  const rows = [
    { ...RETRY_ROWS[0], status: OutboxStatus.DeadLettered },
  ] satisfies SessionOutboxEngineState[];

  assert.deepEqual(readPendingSessionOutboxEngineState(rows), rows);
  assert.deepEqual(rejectedOps(sink), []);
});

test("retry state: a NEWER peer's extra key rides through — the schema is loose, not strict", () => {
  const sink = armTelemetry();
  const richer = [
    { ...RETRY_ROWS[0], lastAttemptDurationMs: 1200, laneGeneration: 4 },
  ];
  const parsed = readPendingSessionOutboxEngineState(richer);
  assert.equal(parsed?.length, 1, "an unknown key must not cost the row");
  assert.equal(parsed?.[0]?.id, RETRY_ROWS[0]?.id);
  assert.equal(parsed?.[0]?.attemptCount, RETRY_ROWS[0]?.attemptCount);
  assert.deepEqual(rejectedOps(sink), []);
});

test("retry state: an older peer that omits the ISS-8617 / ISS-9182 durable counters defaults them to zero", () => {
  const sink = armTelemetry();
  const oldPeerRows = RETRY_ROWS.map((row) => ({
    id: row.id,
    attemptCount: row.attemptCount,
    nextAttemptAt: row.nextAttemptAt,
    lastError: row.lastError,
    laneStalledSince: row.laneStalledSince,
  }));

  assert.deepEqual(
    readPendingSessionOutboxEngineState(oldPeerRows),
    RETRY_ROWS
  );
  assert.deepEqual(rejectedOps(sink), []);
});

test("retry state: every unreadable reply answers UNREADABLE, distinct from an empty budget", () => {
  const sink = armTelemetry();
  const malformed: readonly unknown[] = [
    null,
    undefined,
    42,
    "rows",
    true,
    {},
    { rows: RETRY_ROWS },
    [null],
    [42],
    ["session-alpha"],
    [{ ...RETRY_ROWS[0], id: 7 }],
    [{ ...RETRY_ROWS[0], attemptCount: "3" }],
    [{ ...RETRY_ROWS[0], nextAttemptAt: 1_756_000_000_000 }],
    [{ ...RETRY_ROWS[0], lastError: {} }],
    [{ ...RETRY_ROWS[0], laneStalledSince: false }],
    [RETRY_ROWS[0], { ...RETRY_ROWS[1], attemptCount: null }],
  ];
  for (const value of malformed) {
    resetDbHostReplyRejectionThrottle();
    assert.equal(
      readPendingSessionOutboxEngineState(value),
      undefined,
      `expected ${JSON.stringify(value)} to answer UNREADABLE, not an empty budget`
    );
  }
  assert.equal(rejectedOps(sink).length, malformed.length);
  assert.deepEqual(
    new Set(rejectedOps(sink)),
    new Set([DbHostRejectedReplyOp.LoadPendingSessionOutboxEngineState])
  );
});

test("retry state: an attempt count that is a NUMBER but not a nonnegative integer is refused", () => {
  const sink = armTelemetry();
  const badCounts: readonly number[] = [
    4.5,
    -1,
    -0.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.MAX_SAFE_INTEGER + 2,
  ];
  for (const attemptCount of badCounts) {
    resetDbHostReplyRejectionThrottle();
    assert.equal(
      readPendingSessionOutboxEngineState([{ ...RETRY_ROWS[0], attemptCount }]),
      undefined,
      `expected ${String(attemptCount)} to answer UNREADABLE`
    );
  }
  assert.equal(rejectedOps(sink).length, badCounts.length);

  const clean = armTelemetry();
  for (const attemptCount of [0, 3, 9999]) {
    assert.equal(
      readPendingSessionOutboxEngineState([
        { ...RETRY_ROWS[0], attemptCount },
      ])?.[0]?.attemptCount,
      attemptCount
    );
  }
  assert.deepEqual(rejectedOps(clean), []);
});

test("retry state: ISS-8617 durable counters reject malformed numeric values", () => {
  const sink = armTelemetry();
  const badCounts: readonly number[] = [
    4.5,
    -1,
    -0.5,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.MAX_SAFE_INTEGER + 2,
  ];
  const fields = [
    "permanentAttemptCount",
    "deadLetterRecoveryCount",
    "ackOmittedCycleCount",
  ] as const;

  for (const field of fields) {
    for (const value of badCounts) {
      resetDbHostReplyRejectionThrottle();
      assert.equal(
        readPendingSessionOutboxEngineState([
          { ...RETRY_ROWS[0], [field]: value },
        ]),
        undefined,
        `expected ${field}=${String(value)} to answer UNREADABLE`
      );
    }
  }
  assert.equal(rejectedOps(sink).length, fields.length * badCounts.length);

  const clean = armTelemetry();
  assert.deepEqual(
    readPendingSessionOutboxEngineState([
      {
        ...RETRY_ROWS[0],
        permanentAttemptCount: 6,
        deadLetterRecoveryCount: 2,
      },
    ]),
    [
      {
        ...RETRY_ROWS[0],
        permanentAttemptCount: 6,
        deadLetterRecoveryCount: 2,
      },
    ]
  );
  assert.deepEqual(rejectedOps(clean), []);
});

test("a refused reply reaches the MONITORED lane, carrying its op at error severity", () => {
  const sink = armTelemetry();
  readPersistedSyncState({ observedTopUpdatedAt: 42 });

  const event = sink.find(
    (candidate) => candidate.category === DB_HOST_REPLY_REJECTED_CATEGORY
  );
  assert.ok(event, "the rejection must be emitted on the telemetry transport");
  assert.equal(
    event.severity,
    "error",
    "a peer this build cannot read is an error-severity facet"
  );
  assert.equal(
    event.diagnostics?.dbHostReplyRejected?.op,
    DbHostRejectedReplyOp.LoadSyncState
  );
});

test("a persistently-failing op reports once per window, then RE-ARMS; a sibling op is never silenced by it", () => {
  nodeTestTimers.enable(["Date"], { now: 0 });
  const sink = armTelemetry();
  for (let attempt = 0; attempt < 12; attempt += 1) {
    readPendingSessionOutboxEngineState({ rows: [] });
  }
  assert.deepEqual(
    rejectedOps(sink),
    [DbHostRejectedReplyOp.LoadPendingSessionOutboxEngineState],
    "a fault that spans many ticks is one monitored event"
  );

  readPersistedSyncState({ observedTopUpdatedAt: 42 });
  assert.deepEqual(
    rejectedOps(sink),
    [
      DbHostRejectedReplyOp.LoadPendingSessionOutboxEngineState,
      DbHostRejectedReplyOp.LoadSyncState,
    ],
    "one op's window must not silence another op's first rejection"
  );

  nodeTestTimers.tick(DB_HOST_REPLY_REJECTION_THROTTLE_MS);
  readPendingSessionOutboxEngineState({ rows: [] });
  assert.deepEqual(
    rejectedOps(sink),
    [
      DbHostRejectedReplyOp.LoadPendingSessionOutboxEngineState,
      DbHostRejectedReplyOp.LoadSyncState,
      DbHostRejectedReplyOp.LoadPendingSessionOutboxEngineState,
    ],
    "the window re-arms rather than suppressing the op for the life of the process"
  );
});

test("the refusal carries the op path and NOTHING from the rejected value", () => {
  const sink = armTelemetry();
  readPersistedSyncState({
    observedTopUpdatedAt: 42,
    observedIdsAtTopUpdatedAt: ["secret-session-id"],
    deadLetteredIds: ["another-secret-id"],
  });

  const event = sink.find(
    (candidate) => candidate.category === DB_HOST_REPLY_REJECTED_CATEGORY
  );
  assert.ok(event);
  const serialized = JSON.stringify(event);
  assert.equal(
    serialized.includes("secret-session-id"),
    false,
    "no part of the rejected reply may travel"
  );
  assert.equal(serialized.includes("another-secret-id"), false);
  assert.deepEqual(Object.keys(event.diagnostics?.dbHostReplyRejected ?? {}), [
    "op",
  ]);
});

function retryTarget() {
  const counters = {
    ackOmitted: new Map<string, number>(),
    ackTimeout: new Map<string, number>(),
    unknownAckReason: new Map<string, number>(),
    ingestionFailed: new Map<string, number>(),
    rateLimited: new Map<string, number>(),
    validationFailed: new Map<string, number>(),
  };
  const info: string[] = [];
  const warn: string[] = [];
  return {
    counters,
    info,
    warn,
    target: {
      counters,
      nextRetryAfterMs: new Map<string, number>(),
      laneStalledSinceMsById: new Map<string, number>(),
      deadLetterRecoveryCountById: new Map<string, number>(),
      ackOmittedCycleById: new Map<string, number>(),
      deadLetteredIds: new Set<string>(),
      logInfo: (message: string) => info.push(message),
      logWarn: (message: string) => warn.push(message),
      reportInvalidStallClock: () => {},
    },
  };
}

test("resume: a real reply seeds the persisted retry budget (positive sibling)", async () => {
  armTelemetry();
  const { counters, target, warn } = retryTarget();
  const result = await resumeSessionOutboxEngineState(
    () => RETRY_ROWS,
    target,
    LIVE_SOURCE_STATE
  );

  assert.equal(result.outcome, OutboxResumeOutcome.Seeded);
  assert.equal(result.seeded, 2);
  assert.equal(counters.ingestionFailed.get("session-alpha"), 3);
  assert.deepEqual(warn, [], "a clean resume states no failure");
});

test("resume: a healthy EMPTY outbox is SEEDED, not a failed read", async () => {
  armTelemetry();
  const { target, warn } = retryTarget();
  const result = await resumeSessionOutboxEngineState(
    () => [],
    target,
    LIVE_SOURCE_STATE
  );

  assert.equal(result.outcome, OutboxResumeOutcome.Seeded);
  assert.equal(result.seeded, 0);
  assert.deepEqual(warn, [], "an empty budget is a real answer, not a failure");
});

test("resume: a non-array reply is a FAILED READ, not a seeded-nothing resume", async () => {
  const sink = armTelemetry();
  const { counters, target, warn } = retryTarget();
  const result = await resumeSessionOutboxEngineState(
    () => ({ rows: RETRY_ROWS }),
    target,
    LIVE_SOURCE_STATE
  );

  assert.equal(result.outcome, OutboxResumeOutcome.ReadFailed);
  assert.equal(result.seeded, 0);
  assert.equal(counters.ingestionFailed.size, 0, "no partial seeding");
  assert.match(warn[0] ?? "", FAILED_RETRY_READ);
  assert.deepEqual(rejectedOps(sink), [
    DbHostRejectedReplyOp.LoadPendingSessionOutboxEngineState,
  ]);
});

test("ISS-8116: a retry-state load that resolves under a superseded identity seeds nothing", async () => {
  armTelemetry();
  const { counters, target } = retryTarget();
  let release: (rows: SessionOutboxEngineState[]) => void = () => undefined;
  const parked = new Promise<SessionOutboxEngineState[]>((resolve) => {
    release = resolve;
  });
  let identityIsCurrent = true;
  const seeding = resumeSessionOutboxEngineState(
    () => parked,
    target,
    () => identityIsCurrent
  );

  identityIsCurrent = false;
  release(RETRY_ROWS);
  const result = await seeding;

  assert.equal(result.outcome, OutboxResumeOutcome.Discarded);
  assert.equal(result.seeded, 0, "a superseded load seeds nothing");
  assert.equal(counters.ingestionFailed.size, 0);
  assert.equal(
    target.nextRetryAfterMs.size,
    0,
    "and re-arms no backoff the new identity would inherit"
  );
  assert.equal(target.deadLetteredIds.size, 0);
});

test("resume: a load that THROWS is a FAILED READ and says so on the warn sink", async () => {
  const sink = armTelemetry();
  const { target, info, warn } = retryTarget();
  const result = await resumeSessionOutboxEngineState(
    () => {
      throw new Error("sync_state table is locked");
    },
    target,
    LIVE_SOURCE_STATE
  );

  assert.equal(result.outcome, OutboxResumeOutcome.ReadFailed);
  assert.equal(result.seeded, 0);
  assert.equal(warn.length, 1, "a failed read is stated");
  assert.match(warn[0] ?? "", FAILED_RETRY_READ);
  assert.deepEqual(
    info,
    [],
    "nothing was seeded, so nothing is reported seeded"
  );
  assert.deepEqual(rejectedOps(sink), []);
});

test("service: a malformed persisted cursor still full-backfills the corpus", async () => {
  armTelemetry();
  const source = new FakeSyncSource([
    makeSyncedSession("historic-1", "2026-06-08T12:01:00.000Z"),
    makeSyncedSession("historic-2", "2026-06-08T12:02:00.000Z"),
  ]);
  source.loadSyncState = () =>
    ({
      observedTopUpdatedAt: "zzzz",
      observedIdsAtTopUpdatedAt: [],
      deadLetteredIds: [],
    }) as unknown as PersistedSyncState;

  const sent: string[] = [];
  const service = makeServiceWithIdentity(
    source,
    (batch) => {
      sent.push(...batch.sessions.map((s) => s.externalSessionId));
      return Promise.resolve({ accepted: true });
    },
    "target-malformed-cursor"
  );

  service.start();
  for (let index = 0; index < 5; index += 1) {
    service.refresh();
    await flushAgentSessionSync();
  }
  service.stop();

  assert.deepEqual(
    sent.sort(),
    ["historic-1", "historic-2"],
    "an unreadable cursor must fall back to the full backfill, not resume on it"
  );
});

test("service: a CANONICAL persisted cursor still resumes and skips the backfill", async () => {
  armTelemetry();
  const source = new FakeSyncSource([
    makeSyncedSession("historic-1", "2026-06-08T12:01:00.000Z"),
    makeSyncedSession("historic-2", "2026-06-08T12:02:00.000Z"),
  ]);
  source.seedSyncState(buildAgentSessionSyncSourceKey("target-clean-cursor"), {
    observedTopUpdatedAt: "2026-06-08T12:02:00.000Z",
    observedIdsAtTopUpdatedAt: ["historic-2"],
  });

  const sent: string[] = [];
  const service = makeServiceWithIdentity(
    source,
    (batch) => {
      sent.push(...batch.sessions.map((s) => s.externalSessionId));
      return Promise.resolve({ accepted: true });
    },
    "target-clean-cursor"
  );

  service.start();
  for (let index = 0; index < 5; index += 1) {
    service.refresh();
    await flushAgentSessionSync();
  }
  service.stop();

  assert.deepEqual(
    sent,
    [],
    "a fully-synced canonical cursor must not re-upload history"
  );
});
