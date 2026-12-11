import assert from "node:assert/strict";
import { afterEach, describe, test } from "vitest";
import { Observability } from "../src/main/telemetry/observability.js";
import { reportSyncLaneStall } from "../src/main/telemetry/sync-lane-stall-telemetry.js";
import type { EnrichedTelemetryEvent } from "../src/main/telemetry/telemetry-service.js";
import { resolveDesktopBuildCommit } from "../src/main/util/desktop-build-commit.js";

const SOURCE_BUILD_COMMIT_A = "3fc32f406200b2a46b2a477f2f045527794f24bd";
const SOURCE_BUILD_COMMIT_B = "34dfd645e5b5005755deb1f302d511bf70a818a1";
const RELEASE_BUILD_COMMIT = "9a1c04e7b5d2f83610cc7be4a0d5f92718bb3c6e";

const SERIES_ANCHOR_VERSION = "0.16.69";
const MINTED_RELEASE_VERSION = "0.16.1855";

afterEach(async () => {
  await Observability.shutdown();
  Observability.reset();
});

type TelemetryTrace = NonNullable<EnrichedTelemetryEvent["trace"]>;

function soleTrace(events: EnrichedTelemetryEvent[]): TelemetryTrace {
  const [event, ...extra] = events;
  if (!event || extra.length > 0) {
    throw new Error(
      `expected exactly one telemetry event, got ${events.length}`
    );
  }
  if (!event.trace) {
    throw new Error(`event ${event.category} carries no trace`);
  }
  return event.trace;
}

function stallTraceForBuild(options: {
  desktopClientVersion?: string;
  desktopBuildCommit?: string;
}): TelemetryTrace {
  const events: EnrichedTelemetryEvent[] = [];
  Observability.init({
    telemetrySend: (event) => events.push(event),
    ...options,
  });

  reportSyncLaneStall({
    lane: "session_metadata",
    workCompletedSincePrevious: 12,
    durableCursorAgeMs: 900_000,
    deadLetteredCount: 0,
  });

  if (events[0]?.category !== "sync.durable_cursor.stalled") {
    throw new Error(`expected a stall event, got ${events[0]?.category}`);
  }
  return soleTrace(events);
}

describe("desktop build identity in telemetry (ISS-9743)", () => {
  test("two source builds at different commits are distinguishable", () => {
    const traceA = stallTraceForBuild({
      desktopClientVersion: SERIES_ANCHOR_VERSION,
      desktopBuildCommit: SOURCE_BUILD_COMMIT_A,
    });
    Observability.reset();
    const traceB = stallTraceForBuild({
      desktopClientVersion: SERIES_ANCHOR_VERSION,
      desktopBuildCommit: SOURCE_BUILD_COMMIT_B,
    });

    assert.equal(traceA.desktopBuildCommit, SOURCE_BUILD_COMMIT_A);
    assert.equal(traceB.desktopBuildCommit, SOURCE_BUILD_COMMIT_B);
    assert.notEqual(traceA.desktopBuildCommit, traceB.desktopBuildCommit);

    assert.equal(traceA.desktopClientVersion, SERIES_ANCHOR_VERSION);
    assert.equal(traceA.desktopClientVersion, traceB.desktopClientVersion);
    assert.deepEqual(traceA, {
      commandId: "",
      operationId: "",
      computeTargetId: "",
      desktopClientVersion: SERIES_ANCHOR_VERSION,
      desktopBuildCommit: SOURCE_BUILD_COMMIT_A,
    });
  });

  test("a release build still reports its minted version, and names its commit", () => {
    const events: EnrichedTelemetryEvent[] = [];
    Observability.init({
      telemetrySend: (event) => events.push(event),
      desktopClientVersion: MINTED_RELEASE_VERSION,
      desktopBuildCommit: RELEASE_BUILD_COMMIT,
    });

    Observability.tokenCostPricingMiss({
      model: "some-new-model-v1",
      surface: "synced_session",
      resolveReason: () => "unknown_model",
    });

    assert.deepEqual(soleTrace(events), {
      commandId: "",
      operationId: "",
      computeTargetId: "",
      desktopClientVersion: MINTED_RELEASE_VERSION,
      desktopBuildCommit: RELEASE_BUILD_COMMIT,
    });
    assert.notEqual(MINTED_RELEASE_VERSION, SERIES_ANCHOR_VERSION);
  });

  test("the commit key is omitted, not defaulted, when none can be resolved", () => {
    const trace = stallTraceForBuild({
      desktopClientVersion: SERIES_ANCHOR_VERSION,
    });

    assert.equal(Object.hasOwn(trace, "desktopBuildCommit"), false);
    assert.deepEqual(trace, {
      commandId: "",
      operationId: "",
      computeTargetId: "",
      desktopClientVersion: SERIES_ANCHOR_VERSION,
    });
  });

  test("a caller cannot overwrite the build identity of the process it runs in", () => {
    const events: EnrichedTelemetryEvent[] = [];
    Observability.init({
      telemetrySend: (event) => events.push(event),
      desktopBuildCommit: SOURCE_BUILD_COMMIT_A,
    });

    Observability.getTelemetryEmitter().emit({
      severity: "info",
      category: "sync.durable_cursor.stalled",
      message: "stall",
      trace: { desktopBuildCommit: SOURCE_BUILD_COMMIT_B },
    });

    assert.equal(soleTrace(events).desktopBuildCommit, SOURCE_BUILD_COMMIT_A);
  });

  test("a caller forwarding an absent commit does not put an undefined key on the wire", () => {
    const events: EnrichedTelemetryEvent[] = [];
    Observability.init({ telemetrySend: (event) => events.push(event) });

    Observability.getTelemetryEmitter().emit({
      severity: "info",
      category: "sync.durable_cursor.stalled",
      message: "stall",
      trace: { desktopBuildCommit: undefined },
    });

    assert.equal(Object.hasOwn(soleTrace(events), "desktopBuildCommit"), false);
  });
});

describe("resolveDesktopBuildCommit (ISS-9743)", () => {
  test("returns distinct commits unchanged, so two builds stay distinguishable", () => {
    assert.equal(
      resolveDesktopBuildCommit(SOURCE_BUILD_COMMIT_A),
      SOURCE_BUILD_COMMIT_A
    );
    assert.equal(
      resolveDesktopBuildCommit(SOURCE_BUILD_COMMIT_B),
      SOURCE_BUILD_COMMIT_B
    );
  });

  test("yields undefined for anything that is not a full commit sha", () => {
    for (const notACommit of [
      "",
      "unknown",
      SERIES_ANCHOR_VERSION,
      "3fc32f4",
      SOURCE_BUILD_COMMIT_A.toUpperCase(),
      `${SOURCE_BUILD_COMMIT_A}0`,
    ]) {
      assert.equal(
        resolveDesktopBuildCommit(notACommit),
        undefined,
        `expected no identity for ${JSON.stringify(notACommit)}`
      );
    }
  });
});
