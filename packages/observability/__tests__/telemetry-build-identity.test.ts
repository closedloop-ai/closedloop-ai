import { describe, expect, it } from "vitest";
import { buildTelemetryTraceContext } from "../telemetry/context";
import { desktopTelemetryEventSchema } from "../telemetry/schema";
import { TelemetryCategory } from "../telemetry/telemetry-category";

const SOURCE_BUILD_COMMIT = "3fc32f406200b2a46b2a477f2f045527794f24bd";
const OTHER_SOURCE_BUILD_COMMIT = "34dfd645e5b5005755deb1f302d511bf70a818a1";
const SERIES_ANCHOR_VERSION = "0.16.69";

const REJECTED_BUILD_COMMIT_STRINGS: readonly string[] = [
  "unknown",
  "",
  "3fc32f4",
  SOURCE_BUILD_COMMIT.toUpperCase(),
  `${SOURCE_BUILD_COMMIT}0`,
  SERIES_ANCHOR_VERSION,
];

const REJECTED_WIRE_BUILD_COMMITS: readonly unknown[] = [
  ...REJECTED_BUILD_COMMIT_STRINGS,
  42,
  null,
  { sha: SOURCE_BUILD_COMMIT },
];

function desktopWireEvent(trace: Record<string, unknown>) {
  return {
    schemaVersion: "1",
    category: TelemetryCategory.SyncDurableCursorStalled,
    severity: "error",
    timestamp: "2026-09-08T00:00:00.000Z",
    trace: {
      commandId: "",
      operationId: "",
      computeTargetId: "019d271f-12d1-73ae-924b-479c5f3f2395",
      ...trace,
    },
  };
}

describe("desktop build identity survives telemetry ingest (ISS-9743)", () => {
  it("keeps two source builds at one version distinguishable across the wire", () => {
    const parsedA = desktopTelemetryEventSchema.safeParse(
      desktopWireEvent({
        desktopClientVersion: SERIES_ANCHOR_VERSION,
        desktopBuildCommit: SOURCE_BUILD_COMMIT,
      })
    );
    const parsedB = desktopTelemetryEventSchema.safeParse(
      desktopWireEvent({
        desktopClientVersion: SERIES_ANCHOR_VERSION,
        desktopBuildCommit: OTHER_SOURCE_BUILD_COMMIT,
      })
    );

    expect(parsedA.success).toBe(true);
    expect(parsedB.success).toBe(true);
    const commitA = parsedA.success
      ? parsedA.data.trace.desktopBuildCommit
      : undefined;
    const commitB = parsedB.success
      ? parsedB.data.trace.desktopBuildCommit
      : undefined;

    expect(commitA).toBe(SOURCE_BUILD_COMMIT);
    expect(commitB).toBe(OTHER_SOURCE_BUILD_COMMIT);
    expect(commitA).not.toBe(commitB);
  });

  it("leaves the key off the parsed trace when the client sent none", () => {
    const parsed = desktopTelemetryEventSchema.safeParse(
      desktopWireEvent({ desktopClientVersion: SERIES_ANCHOR_VERSION })
    );

    expect(parsed.success).toBe(true);
    expect(
      parsed.success && Object.hasOwn(parsed.data.trace, "desktopBuildCommit")
    ).toBe(false);
  });
});

describe("desktop build identity is validated at the wire boundary (ISS-9743)", () => {
  it("records nothing for a value that is not a full commit sha", () => {
    const outcomes = REJECTED_WIRE_BUILD_COMMITS.map((desktopBuildCommit) => {
      const parsed = desktopTelemetryEventSchema.safeParse(
        desktopWireEvent({
          desktopClientVersion: SERIES_ANCHOR_VERSION,
          desktopBuildCommit,
        })
      );
      return {
        sent: desktopBuildCommit,
        recorded: parsed.success
          ? Object.hasOwn(parsed.data.trace, "desktopBuildCommit")
          : "event rejected",
      };
    });

    expect(outcomes).toEqual(
      REJECTED_WIRE_BUILD_COMMITS.map((sent) => ({ sent, recorded: false }))
    );
  });

  it("keeps the rest of the span when a skewed client sends a bad commit", () => {
    const parsed = desktopTelemetryEventSchema.safeParse(
      desktopWireEvent({
        desktopClientVersion: SERIES_ANCHOR_VERSION,
        desktopBuildCommit: "unknown",
      })
    );

    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.trace).toEqual({
      commandId: "",
      operationId: "",
      computeTargetId: "019d271f-12d1-73ae-924b-479c5f3f2395",
      desktopClientVersion: SERIES_ANCHOR_VERSION,
      loopSessionId: undefined,
    });
  });

  it("still carries a real commit through the tightened boundary", () => {
    const parsed = desktopTelemetryEventSchema.safeParse(
      desktopWireEvent({ desktopBuildCommit: SOURCE_BUILD_COMMIT })
    );

    expect(parsed.success && parsed.data.trace.desktopBuildCommit).toBe(
      SOURCE_BUILD_COMMIT
    );
  });
});

describe("buildTelemetryTraceContext build identity (ISS-9743)", () => {
  it("carries an explicit commit through", () => {
    expect(
      buildTelemetryTraceContext({ desktopBuildCommit: SOURCE_BUILD_COMMIT })
        .desktopBuildCommit
    ).toBe(SOURCE_BUILD_COMMIT);
  });

  it("omits the key entirely rather than defaulting it", () => {
    expect(
      Object.hasOwn(buildTelemetryTraceContext({}), "desktopBuildCommit")
    ).toBe(false);
  });

  it("omits a commit that is not a full sha, on the last hop before the sink", () => {
    const outcomes = REJECTED_BUILD_COMMIT_STRINGS.map(
      (desktopBuildCommit) => ({
        sent: desktopBuildCommit,
        recorded: Object.hasOwn(
          buildTelemetryTraceContext({ desktopBuildCommit }),
          "desktopBuildCommit"
        ),
      })
    );

    expect(outcomes).toEqual(
      REJECTED_BUILD_COMMIT_STRINGS.map((sent) => ({ sent, recorded: false }))
    );
  });
});
