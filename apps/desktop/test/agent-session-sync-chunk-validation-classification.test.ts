import assert from "node:assert/strict";
import { AgentSessionSyncMode } from "@repo/api/src/types/agent-session";
import { test } from "vitest";
import {
  applyBoundedFailureFold,
  type BoundedFailureFoldConfig,
} from "../src/main/agent-sync/agent-session-sync-ack-fold.js";
import {
  DEAD_LETTER_RETRY_MAX_MS,
  MAX_CHUNK_ENVELOPE_DEAD_LETTERS,
  MAX_CONSECUTIVE_VALIDATION_FAILED,
  SESSION_PAYLOAD_CONTENT_BYTE_CAP,
  VALIDATION_FAILED_BACKOFF_MS,
} from "../src/main/agent-sync/agent-session-sync-backoff-policy.js";
import type {
  AgentSessionSyncBatch,
  SyncedAgentSession,
} from "../src/main/agent-sync/agent-session-sync-contract.js";
import { prepareAgentSessionPayload } from "../src/main/agent-sync/agent-session-sync-payload.js";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import { buildAgentSessionSyncSourceKey } from "../src/main/agent-sync/agent-session-sync-source.js";
import {
  applyValidationFailure,
  CHUNK_VALIDATION_EXHAUSTED_REASON,
  CHUNK_VALIDATION_FAILED_REASON,
  classifyValidationFailure,
  isMultiPartSyncEnvelope,
  isValidationFailureReason,
  VALIDATION_FAILED_REASON,
  ValidationFailureClass,
  ValidationFailureDetail,
} from "../src/main/agent-sync/agent-session-sync-validation-failure.js";
import { DesktopAgentSessionsAckReason } from "../src/main/cloud/cloud-protocol.js";
import { pumpSyncDrainTurn } from "./agent-session-sync-service-fixtures.js";
import { FakeSyncSource, makeSyncedSession } from "./fake-sync-source.js";

const COMPUTE_TARGET = "chunk-validation-target";
const SOURCE_KEY = buildAgentSessionSyncSourceKey(COMPUTE_TARGET);
const OVERSIZED_ID = "session-oversized";
const WHOLE_ID = "session-whole";
const OVERSIZED_EVENT_COUNT = 6000;
const MAX_DRIVE_STEPS = 60;

function buildOversizedSession(): SyncedAgentSession {
  return makeSyncedSession(
    OVERSIZED_ID,
    "2026-06-08T13:00:00.000Z",
    Array.from({ length: OVERSIZED_EVENT_COUNT }, (_, i) => ({
      externalEventId: `evt-${i}`,
      eventType: "ToolUse",
      toolName: "Read",
      createdAt: "2026-06-08T12:30:00.000Z",
    }))
  );
}

async function withPinnedClock(
  body: (clock: { advance: (ms: number) => void }) => Promise<void> | void
): Promise<void> {
  const realNow = Date.now;
  let virtualNow = realNow();
  Date.now = () => virtualNow;
  try {
    await body({
      advance: (ms) => {
        virtualNow += ms;
      },
    });
  } finally {
    Date.now = realNow;
  }
}

type DriveResult = { sends: number; acceptedIds: Set<string> };

async function driveUntilAcceptedOrExhausted(
  session: SyncedAgentSession,
  rejectFirstSends: number
): Promise<DriveResult> {
  const source = new FakeSyncSource([session]);
  const acceptedIds = new Set<string>();
  let sends = 0;
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: (batch: AgentSessionSyncBatch) => {
      sends += 1;
      if (sends <= rejectFirstSends) {
        return Promise.resolve({
          accepted: false as const,
          reason: DesktopAgentSessionsAckReason.ValidationFailed,
        });
      }
      for (const sent of batch.sessions) {
        acceptedIds.add(sent.externalSessionId);
      }
      return Promise.resolve({ accepted: true as const });
    },
  });

  await withPinnedClock(async ({ advance }) => {
    service.start();
    for (let step = 0; step < MAX_DRIVE_STEPS; step += 1) {
      await pumpSyncDrainTurn();
      if (acceptedIds.size > 0 && service.getSyncProgress().caughtUp) {
        return;
      }
      advance(DEAD_LETTER_RETRY_MAX_MS + VALIDATION_FAILED_BACKOFF_MS + 1);
      service.refresh();
    }
  });
  service.stop();
  return { sends, acceptedIds };
}

async function countSendsBeforeFirstDeadLetter(
  session: SyncedAgentSession
): Promise<{ sends: number; outboxReason: string | undefined }> {
  const source = new FakeSyncSource([session]);
  let sends = 0;
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: () => {
      sends += 1;
      return Promise.resolve({
        accepted: false as const,
        reason: DesktopAgentSessionsAckReason.ValidationFailed,
      });
    },
  });

  let sendsAtDeadLetter: number | null = null;
  await withPinnedClock(async ({ advance }) => {
    service.start();
    for (let step = 0; step < MAX_DRIVE_STEPS; step += 1) {
      await pumpSyncDrainTurn();
      if (service.getSyncProgress().deadLetteredSessions > 0) {
        sendsAtDeadLetter = sends;
        return;
      }
      advance(VALIDATION_FAILED_BACKOFF_MS + 1);
      service.refresh();
    }
  });
  const outboxReason = source.outbox.get(
    `${SOURCE_KEY}\0${OVERSIZED_ID}`
  )?.reason;
  service.stop();
  if (sendsAtDeadLetter === null) {
    throw new Error(
      `the session never dead-lettered after ${sends} rejected sends — the retry budget is unbounded`
    );
  }
  return { sends: sendsAtDeadLetter, outboxReason };
}

test("ISS-5090: the real preparer splits an oversized session into a multi-part envelope the classifier recognizes", () => {
  const prepared = prepareAgentSessionPayload(
    buildOversizedSession(),
    SESSION_PAYLOAD_CONTENT_BYTE_CAP
  );
  assert.equal(prepared.kind, "chunked");
  if (prepared.kind !== "chunked") {
    return;
  }
  assert.ok(
    prepared.chunkCount > 1,
    "the fixture must actually span multiple parts"
  );

  const partBatch = {
    sessions: [prepared.firstChunk],
  } as AgentSessionSyncBatch;
  assert.equal(
    isMultiPartSyncEnvelope(partBatch),
    true,
    "a part of a multi-part sequence is a multi-part envelope"
  );
  assert.equal(
    classifyValidationFailure(1, isMultiPartSyncEnvelope(partBatch)),
    ValidationFailureClass.ChunkEnvelope
  );

  const wholeBatch = {
    sessions: [makeSyncedSession(WHOLE_ID, "2026-06-08T13:00:00.000Z")],
  } as AgentSessionSyncBatch;
  assert.equal(isMultiPartSyncEnvelope(wholeBatch), false);
  assert.equal(
    classifyValidationFailure(1, false),
    ValidationFailureClass.Row,
    "a whole-session rejection stays row-attributable"
  );
  const singlePartBatch = {
    sessions: [{ ...prepared.firstChunk, chunk: { index: 0, total: 1 } }],
  } as AgentSessionSyncBatch;
  assert.equal(isMultiPartSyncEnvelope(singlePartBatch), false);

  assert.equal(
    classifyValidationFailure(3, false),
    ValidationFailureClass.Bisect
  );
});

test("ISS-5090: a rejected chunk part dead-letters as the ENVELOPE class, not as a row defect", async () => {
  const chunked = await countSendsBeforeFirstDeadLetter(
    buildOversizedSession()
  );

  assert.equal(
    chunked.outboxReason,
    CHUNK_VALIDATION_FAILED_REASON,
    "the durable outbox records the envelope class, so an operator can tell it from a row defect"
  );
  assert.equal(
    chunked.sends,
    MAX_CONSECUTIVE_VALIDATION_FAILED,
    "the classification changes how an exhausted budget is reported, not how large it is"
  );
});

test("ISS-5090: a chunk-envelope dead-letter is RECOVERABLE — a later-accepting server still gets the session in-process", async () => {
  const rejectFirstSends = MAX_CONSECUTIVE_VALIDATION_FAILED * 2 + 1;
  const result = await driveUntilAcceptedOrExhausted(
    buildOversizedSession(),
    rejectFirstSends
  );

  assert.deepEqual(
    [...result.acceptedIds],
    [OVERSIZED_ID],
    `the session never reached the cloud after ${result.sends} attempts — a rejected chunk envelope parked a valid session`
  );
});

test("ISS-5090: a WHOLE-session validation_failed keeps its deterministic budget and terminal dead-letter", async () => {
  const source = new FakeSyncSource([
    makeSyncedSession(WHOLE_ID, "2026-06-08T13:00:00.000Z"),
  ]);
  let sends = 0;
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: () => {
      sends += 1;
      return Promise.resolve({
        accepted: false as const,
        reason: DesktopAgentSessionsAckReason.ValidationFailed,
      });
    },
  });

  let sendsAtDeadLetter: number | null = null;
  await withPinnedClock(async ({ advance }) => {
    service.start();
    for (let step = 0; step < MAX_DRIVE_STEPS; step += 1) {
      await pumpSyncDrainTurn();
      if (
        sendsAtDeadLetter === null &&
        service.getSyncProgress().deadLetteredSessions > 0
      ) {
        sendsAtDeadLetter = sends;
      }
      advance(VALIDATION_FAILED_BACKOFF_MS + 1);
      service.refresh();
    }
  });
  const outboxEntry = source.outbox.get(`${SOURCE_KEY}\0${WHOLE_ID}`);
  service.stop();

  assert.equal(
    sendsAtDeadLetter,
    MAX_CONSECUTIVE_VALIDATION_FAILED,
    "a whole-session rejection still dead-letters on the small deterministic budget"
  );
  assert.equal(
    outboxEntry?.reason,
    VALIDATION_FAILED_REASON,
    "the durable outbox still records the row-attributable class for a whole-session rejection"
  );
});

test("ISS-5090: the recoverable re-drive is BOUNDED — a permanently-rejected chunk sequence goes terminal", async () => {
  const source = new FakeSyncSource([buildOversizedSession()]);
  let sends = 0;
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: () => {
      sends += 1;
      return Promise.resolve({
        accepted: false as const,
        reason: DesktopAgentSessionsAckReason.ValidationFailed,
      });
    },
  });

  let sendsAtTerminal: number | null = null;
  await withPinnedClock(async ({ advance }) => {
    service.start();
    for (let step = 0; step < MAX_DRIVE_STEPS; step += 1) {
      await pumpSyncDrainTurn();
      if (
        sendsAtTerminal === null &&
        source.outbox.get(`${SOURCE_KEY}\0${OVERSIZED_ID}`)?.reason ===
          CHUNK_VALIDATION_EXHAUSTED_REASON
      ) {
        sendsAtTerminal = sends;
      }
      advance(DEAD_LETTER_RETRY_MAX_MS + VALIDATION_FAILED_BACKOFF_MS + 1);
      service.refresh();
    }
  });
  const totalSends = sends;
  service.stop();

  assert.notEqual(
    sendsAtTerminal,
    null,
    `the envelope class never went terminal after ${totalSends} rejected sends — the re-drive is unbounded`
  );
  const boundedCeiling =
    MAX_CONSECUTIVE_VALIDATION_FAILED * (MAX_CHUNK_ENVELOPE_DEAD_LETTERS + 2);
  assert.ok(
    totalSends <= boundedCeiling,
    `expected at most ${boundedCeiling} rejected sends once the class goes terminal, saw ${totalSends}`
  );
});

test("ISS-5090: a MULTI-id envelope still bisects even when it carries a chunk marker", () => {
  const prepared = prepareAgentSessionPayload(
    buildOversizedSession(),
    SESSION_PAYLOAD_CONTENT_BYTE_CAP
  );
  assert.equal(prepared.kind, "chunked");
  if (prepared.kind !== "chunked") {
    return;
  }
  const mixedBatch = {
    sessions: [
      prepared.firstChunk,
      makeSyncedSession(WHOLE_ID, "2026-06-08T13:00:00.000Z"),
    ],
  } as AgentSessionSyncBatch;

  assert.equal(isMultiPartSyncEnvelope(mixedBatch), true);
  assert.equal(
    classifyValidationFailure(2, isMultiPartSyncEnvelope(mixedBatch)),
    ValidationFailureClass.Bisect,
    "a multi-id rejection must bisect before any envelope attribution applies"
  );
});

test("ISS-5090: a session whose envelope shape FLIPS between attempts still reaches a dead-letter", () => {
  const counter = new Map<string, number>();
  const deadLettered: string[] = [];
  const deps = {
    counter,
    recoverableDeadLetterCountFor: () => 0,
    markForBisection: () => {
      throw new Error("single-id rejections must never bisect");
    },
    clearBisectionFlag: () => undefined,
    applyBoundedFold: (config: BoundedFailureFoldConfig) =>
      applyBoundedFailureFold(config, {
        nextRetryAfterMs: new Map<string, number>(),
        clearFailureStateForId: (id) => counter.delete(id),
        markDeadLettered: (id) => deadLettered.push(id),
        dequeue: () => undefined,
        recordOutboxRetry: () => undefined,
        queueSizes: () => ({ incremental: 0, backfill: 0, deadLettered: 0 }),
        logWarn: () => undefined,
        logInfo: () => undefined,
        formatBytes: (bytes) => `${bytes}B`,
      }),
    logInfo: () => undefined,
    formatBytes: (bytes: number) => `${bytes}B`,
  };

  for (
    let attempt = 0;
    attempt < MAX_CONSECUTIVE_VALIDATION_FAILED;
    attempt++
  ) {
    applyValidationFailure(
      {
        syncMode: AgentSessionSyncMode.Backfill,
        ids: [OVERSIZED_ID],
        payloadBytes: 1024,
        multiPartEnvelope: attempt % 2 === 0,
      },
      deps
    );
  }

  assert.deepEqual(
    deadLettered,
    [OVERSIZED_ID],
    "an alternating envelope shape must still exhaust ONE shared budget and dead-letter"
  );
});

test("ISS-8617: row-attributable validation defers persist the permanent budget", async () => {
  const counter = new Map<string, number>();
  const outboxRetries: Array<{
    id: string;
    attemptCount: number;
    reason: string;
    permanentAttemptCount?: number | null;
  }> = [];
  await withPinnedClock(() => {
    applyValidationFailure(
      {
        syncMode: AgentSessionSyncMode.Backfill,
        ids: [WHOLE_ID],
        payloadBytes: 1024,
        multiPartEnvelope: false,
      },
      {
        counter,
        recoverableDeadLetterCountFor: () => 0,
        markForBisection: () => {
          throw new Error("single-id rejections must never bisect");
        },
        clearBisectionFlag: () => undefined,
        applyBoundedFold: (config: BoundedFailureFoldConfig) =>
          applyBoundedFailureFold(config, {
            nextRetryAfterMs: new Map<string, number>(),
            clearFailureStateForId: (id) => counter.delete(id),
            markDeadLettered: () => undefined,
            dequeue: () => undefined,
            recordOutboxRetry: (
              id,
              attemptCount,
              _nextAttemptAt,
              reason,
              permanentAttemptCount
            ) =>
              outboxRetries.push({
                id,
                attemptCount,
                reason,
                permanentAttemptCount,
              }),
            queueSizes: () => ({
              incremental: 0,
              backfill: 0,
              deadLettered: 0,
            }),
            logWarn: () => undefined,
            logInfo: () => undefined,
            formatBytes: (bytes) => `${bytes}B`,
          }),
        logInfo: () => undefined,
        formatBytes: (bytes: number) => `${bytes}B`,
      }
    );
  });

  assert.deepEqual(outboxRetries, [
    {
      id: WHOLE_ID,
      attemptCount: 1,
      reason: VALIDATION_FAILED_REASON,
      permanentAttemptCount: 1,
    },
  ]);
});

const UNKNOWN_SERVER_DETAIL = "a_reason_this_build_has_never_heard_of";

type DetailDriveResult = {
  sends: number;
  peakDeadLettered: number;
  accepted: boolean;
  outboxReason: string | undefined;
};

async function driveWithRejectionDetail(
  detail: string | undefined,
  rejectFirstSends: number
): Promise<DetailDriveResult> {
  const source = new FakeSyncSource([
    makeSyncedSession(WHOLE_ID, "2026-06-08T13:00:00.000Z"),
  ]);
  let sends = 0;
  let accepted = false;
  let peakDeadLettered = 0;
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    getSyncComputeTargetId: () => COMPUTE_TARGET,
    sendBatch: () => {
      sends += 1;
      if (sends <= rejectFirstSends) {
        return Promise.resolve({
          accepted: false as const,
          reason: DesktopAgentSessionsAckReason.ValidationFailed,
          ...(detail ? { detail } : {}),
        });
      }
      accepted = true;
      return Promise.resolve({ accepted: true as const });
    },
  });

  await withPinnedClock(async ({ advance }) => {
    service.start();
    for (let step = 0; step < MAX_DRIVE_STEPS; step += 1) {
      await pumpSyncDrainTurn();
      const progress = service.getSyncProgress();
      if (sends <= rejectFirstSends) {
        peakDeadLettered = Math.max(
          peakDeadLettered,
          progress.deadLetteredSessions
        );
      }
      if (accepted && progress.caughtUp) {
        return;
      }
      advance(DEAD_LETTER_RETRY_MAX_MS + VALIDATION_FAILED_BACKOFF_MS + 1);
      service.refresh();
    }
  });
  const outboxReason = source.outbox.get(`${SOURCE_KEY}\0${WHOLE_ID}`)?.reason;
  service.stop();
  return { sends, peakDeadLettered, accepted, outboxReason };
}

test("ISS-5090: a schema_version_invalid rejection is lane-wide and budget-neutral through the real service", async () => {
  const rejectFirstSends = MAX_CONSECUTIVE_VALIDATION_FAILED * 3;
  const result = await driveWithRejectionDetail(
    ValidationFailureDetail.SchemaVersionInvalid,
    rejectFirstSends
  );

  assert.equal(
    result.sends,
    rejectFirstSends + 1,
    `expected ${rejectFirstSends} rejected sends then one accepted, saw ${result.sends} — the skew defer stopped re-driving the batch`
  );
  assert.equal(
    result.peakDeadLettered,
    0,
    `a schema-skew rejection charged a session's budget and dead-lettered it after ${result.sends} sends — skew must be budget-neutral`
  );
  assert.equal(
    isValidationFailureReason(result.outboxReason ?? null),
    false,
    "a budget-neutral skew defer must write no durable validation-failure last_error, or resume would replay it as a consecutive rejection"
  );
  assert.equal(
    result.accepted,
    true,
    `the session never reached the cloud after ${result.sends} sends — the skew defer parked a valid session instead of holding it queued`
  );
});

test("ISS-5090: an UNKNOWN details.reason degrades to the existing generic classification", async () => {
  const unknown = await driveWithRejectionDetail(
    UNKNOWN_SERVER_DETAIL,
    Number.POSITIVE_INFINITY
  );
  const omitted = await driveWithRejectionDetail(
    undefined,
    Number.POSITIVE_INFINITY
  );

  assert.ok(
    unknown.peakDeadLettered > 0,
    "an unknown reason must not be treated as skew — it still spends the row budget and dead-letters"
  );
  assert.equal(
    unknown.outboxReason,
    VALIDATION_FAILED_REASON,
    "an unknown reason records the row-attributable class, exactly as a detail-free rejection does"
  );
  assert.equal(
    omitted.outboxReason,
    VALIDATION_FAILED_REASON,
    "an older API that sends no details.reason is unchanged by the discriminator"
  );
});

test("ISS-5090: the schema-skew discriminator is read BEFORE the envelope/row split", () => {
  for (const [idCount, multiPart] of [
    [1, false],
    [1, true],
    [3, false],
    [3, true],
  ] as const) {
    assert.equal(
      classifyValidationFailure(
        idCount,
        multiPart,
        ValidationFailureDetail.SchemaVersionInvalid
      ),
      ValidationFailureClass.LaneWide,
      `schema skew must outrank the batch shape (ids=${idCount}, multiPart=${multiPart})`
    );
  }

  assert.equal(
    classifyValidationFailure(1, true, UNKNOWN_SERVER_DETAIL),
    ValidationFailureClass.ChunkEnvelope
  );
  assert.equal(
    classifyValidationFailure(1, false, UNKNOWN_SERVER_DETAIL),
    ValidationFailureClass.Row
  );
  assert.equal(
    classifyValidationFailure(3, false, UNKNOWN_SERVER_DETAIL),
    ValidationFailureClass.Bisect
  );
  assert.equal(
    classifyValidationFailure(1, false, undefined),
    ValidationFailureClass.Row,
    "an omitted details.reason is the older-API shape and must not change classification"
  );

  const OVERSIZE_PAYLOAD_REASON = "monitored_activity_target_budget_exceeded";
  assert.notEqual(
    OVERSIZE_PAYLOAD_REASON,
    ValidationFailureDetail.SchemaVersionInvalid,
    "guard: if this string ever becomes a discriminator, the case below stops testing skew and must be rewritten"
  );
  assert.equal(
    classifyValidationFailure(4, false, OVERSIZE_PAYLOAD_REASON),
    ValidationFailureClass.Bisect,
    "the new server reason must fall through to the shape-derived class on a build that has never heard of it"
  );
});

const LANE_ID = "session-lane-wide";

test("ISS-8734: a compute_target_id_invalid 400 is lane-wide and dead-letters nothing", () => {
  for (const [idCount, multiPart] of [
    [1, false],
    [1, true],
    [3, false],
    [3, true],
  ] as const) {
    assert.equal(
      classifyValidationFailure(
        idCount,
        multiPart,
        ValidationFailureDetail.ComputeTargetIdInvalid
      ),
      ValidationFailureClass.LaneWide,
      `a malformed computeTargetId must outrank the batch shape (ids=${idCount}, multiPart=${multiPart})`
    );
  }

  const counter = new Map<string, number>();
  const deadLettered: string[] = [];
  const deps = {
    counter,
    recoverableDeadLetterCountFor: () => 0,
    markForBisection: () => {
      throw new Error("a lane-wide rejection must never bisect");
    },
    clearBisectionFlag: () => {
      throw new Error(
        "a lane-wide rejection proves nothing about which row is poison"
      );
    },
    applyBoundedFold: (config: BoundedFailureFoldConfig) =>
      applyBoundedFailureFold(config, {
        nextRetryAfterMs: new Map<string, number>(),
        clearFailureStateForId: (id) => counter.delete(id),
        markDeadLettered: (id) => deadLettered.push(id),
        dequeue: () => undefined,
        recordOutboxRetry: () => undefined,
        queueSizes: () => ({ incremental: 0, backfill: 0, deadLettered: 0 }),
        logWarn: () => undefined,
        logInfo: () => undefined,
        formatBytes: (bytes) => `${bytes}B`,
      }),
    logInfo: () => undefined,
    formatBytes: (bytes: number) => `${bytes}B`,
  };

  for (
    let attempt = 0;
    attempt <= MAX_CONSECUTIVE_VALIDATION_FAILED;
    attempt++
  ) {
    applyValidationFailure(
      {
        syncMode: AgentSessionSyncMode.Backfill,
        ids: [LANE_ID],
        payloadBytes: 1024,
        multiPartEnvelope: false,
        detail: ValidationFailureDetail.ComputeTargetIdInvalid,
      },
      deps
    );
  }

  assert.deepEqual(
    deadLettered,
    [],
    "a lane-wide computeTargetId rejection must never dead-letter a session — the 500 it replaced self-healed"
  );
  assert.equal(
    counter.get(LANE_ID),
    undefined,
    "no session's consecutive-rejection budget may be charged for lane state"
  );
});

const MALFORMED_SERVER_DETAIL =
  "reason one\nfake: forged second log line\r\u001B[31mred\u0000\u007F";

const CONTROL_PREFIX_LENGTH = 200;

const SERVER_DETAIL_TAIL_PATTERN = /\(server detail: (x+)\)/;

function findControlCharCode(value: string): number | undefined {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code <= 0x1f || code === 0x7f) {
      return code;
    }
  }
  return undefined;
}

function captureRejectionLogs(detail: string | undefined): string[] {
  const messages: string[] = [];
  applyValidationFailure(
    {
      syncMode: AgentSessionSyncMode.Backfill,
      ids: [WHOLE_ID],
      payloadBytes: 1024,
      multiPartEnvelope: false,
      ...(detail === undefined ? {} : { detail }),
    },
    {
      counter: new Map<string, number>(),
      recoverableDeadLetterCountFor: () => 0,
      markForBisection: () => {
        throw new Error("a single-id rejection must never bisect");
      },
      clearBisectionFlag: () => undefined,
      applyBoundedFold: () => undefined,
      logInfo: (message: string) => messages.push(message),
      formatBytes: (bytes: number) => `${bytes}B`,
    }
  );
  return messages;
}

test("ISS-5090: a malformed details.reason cannot inject control characters into the log sink", () => {
  const messages = captureRejectionLogs(MALFORMED_SERVER_DETAIL);

  assert.equal(
    messages.length,
    1,
    "a detail-carrying rejection must log exactly once — that line is the sink under test"
  );
  const control = findControlCharCode(messages[0]);
  assert.equal(
    control,
    undefined,
    `the log line reached the console sink carrying U+${(control ?? 0)
      .toString(16)
      .padStart(4, "0")
      .toUpperCase()} — C0/DEL must be stripped before interpolation`
  );
  assert.ok(
    messages[0].includes(
      "(server detail: reason onefake: forged second log line[31mred)"
    ),
    `the printable residue must survive stripping rather than the whole detail being dropped, got: ${messages[0]}`
  );
});

test("ISS-5090: sanitizing the server detail adds no marker and emits no hollow suffix", () => {
  const clean = captureRejectionLogs(UNKNOWN_SERVER_DETAIL);
  assert.equal(clean.length, 1, "a clean detail still logs its suffix");
  assert.ok(
    clean[0].includes(`(server detail: ${UNKNOWN_SERVER_DETAIL})`),
    `a detail with nothing to strip must pass through unchanged and unmarked, got: ${clean[0]}`
  );

  assert.deepEqual(
    captureRejectionLogs("\n\r\u001B\u0000\u007F"),
    captureRejectionLogs(undefined),
    "a fully-stripped detail must read identically to an absent one — never a hollow `(server detail: )`"
  );
});

test("ISS-5090: the logged-detail cap measures the SANITIZED string, not the raw one", () => {
  const messages = captureRejectionLogs(
    "\n".repeat(CONTROL_PREFIX_LENGTH) + "x".repeat(CONTROL_PREFIX_LENGTH)
  );

  assert.equal(messages.length, 1, "the surviving tail must still be logged");
  const match = SERVER_DETAIL_TAIL_PATTERN.exec(messages[0]);
  assert.ok(
    match,
    `the printable tail was truncated away — the cap ran before the strip, got: ${messages[0]}`
  );
  assert.ok(
    match[1].length < CONTROL_PREFIX_LENGTH,
    `the cap did not apply to the sanitized detail (${match[1].length} characters echoed)`
  );
});
