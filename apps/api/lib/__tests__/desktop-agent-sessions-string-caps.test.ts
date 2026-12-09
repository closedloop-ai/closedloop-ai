import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
  SessionTraceCorrectionSourceKind,
  SessionTracePhaseSourceType,
  SessionTraceThrottleSourceType,
} from "@repo/api/src/types/agent-session";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { describe, expect, it } from "vitest";
import {
  parseDesktopAgentSessionsPayload,
  syncedComponentSchema,
} from "../desktop-agent-sessions-schema";

const OVER_ANY_IDENTITY_CAP = 5000;
const OVER_TRACE_SOURCE_CAP = 1000;
const OVER_CONTENT_CAP = 300_000;

const identityString = "x".repeat(OVER_ANY_IDENTITY_CAP);
const traceString = "y".repeat(OVER_TRACE_SOURCE_CAP);
const contentString = "z".repeat(OVER_CONTENT_CAP);

const baseSession = {
  externalSessionId: "sess-1",
  name: "Session One",
  status: SESSION_STATUS.ACTIVE,
  harness: "claude",
  cwd: "/tmp/worktree",
  model: "claude-sonnet-4",
  startedAt: "2026-05-20T17:00:00.000Z",
  updatedAt: "2026-05-20T17:05:00.000Z",
  metadata: { source: "desktop" },
  attribution: {
    repositoryFullName: "closedloop-ai/closedloop-ai",
    worktreePath: null,
    sourceArtifactId: "artifact-1",
    sourceLoopId: null,
    baseBranch: null,
  },
  agents: [],
  events: [],
  tokenUsageByModel: [],
};

function parseWithSessionFields(fields: Record<string, unknown>) {
  return parseDesktopAgentSessionsPayload({
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: "7bf9fe88-9a77-471d-a0ce-2b14a7fd5f4a",
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: 1,
    sessions: [{ ...baseSession, ...fields }],
  });
}

function parsedSession(fields: Record<string, unknown>) {
  const result = parseWithSessionFields(fields);
  if (!result.ok) {
    throw new Error(`payload rejected: ${result.reason}`);
  }
  return result.payload.sessions[0];
}

describe("ISS-8051: session-level strings carry no REJECTING length cap", () => {
  it("truncates an over-long billingMode instead of rejecting its batch", () => {
    const session = parsedSession({ billingMode: identityString });

    expect(session.billingMode).toHaveLength(64);
  });

  it("folds an unresolvable deviceTimeZone to null instead of rejecting its batch", () => {
    const session = parsedSession({ deviceTimeZone: identityString });

    expect(session.deviceTimeZone).toBeNull();
  });

  it("preserves a resolvable deviceTimeZone, canonical or legacy alias", () => {
    expect(
      parsedSession({ deviceTimeZone: "America/Chicago" }).deviceTimeZone
    ).toBe("America/Chicago");
    expect(parsedSession({ deviceTimeZone: "US/Pacific" }).deviceTimeZone).toBe(
      "US/Pacific"
    );
  });

  it("still rejects an EMPTY billingMode and deviceTimeZone", () => {
    expect(parseWithSessionFields({ billingMode: "" }).ok).toBe(false);
    expect(parseWithSessionFields({ deviceTimeZone: "" }).ok).toBe(false);
  });

  it("accepts and preserves an over-long PR title and status", () => {
    const session = parsedSession({
      prs: [{ num: 42, title: identityString, status: identityString }],
    });

    expect(session.prs?.[0]?.title).toHaveLength(OVER_ANY_IDENTITY_CAP);
    expect(session.prs?.[0]?.status).toHaveLength(OVER_ANY_IDENTITY_CAP);
  });

  it("accepts and preserves an over-long diff-stat source on both lanes", () => {
    const stats = {
      linesAdded: 1,
      linesRemoved: 1,
      filesChanged: 1,
      source: identityString,
    };
    const session = parsedSession({
      gitDiffStats: stats,
      branchDiffStats: stats,
    });

    expect(session.gitDiffStats?.source).toHaveLength(OVER_ANY_IDENTITY_CAP);
    expect(session.branchDiffStats?.source).toHaveLength(OVER_ANY_IDENTITY_CAP);
  });

  it("accepts and preserves an over-long activity-bucket label and model key", () => {
    const session = parsedSession({
      activityBuckets: [
        {
          label: identityString,
          cIn: 0,
          cOut: 0,
          cCache: 0,
          total: 0,
          toolStart: 0,
          tl0: null,
          byModel: { [identityString]: { cIn: 0, cOut: 0, cCache: 0 } },
        },
      ],
    });

    expect(session.activityBuckets?.[0]?.label).toHaveLength(
      OVER_ANY_IDENTITY_CAP
    );
    expect(
      Object.keys(session.activityBuckets?.[0]?.byModel ?? {})[0]
    ).toHaveLength(OVER_ANY_IDENTITY_CAP);
  });

  it("accepts and preserves an over-long activity-segment phase and evidence layer", () => {
    const session = parsedSession({
      activitySegmentRows: [
        {
          phase: identityString,
          startMs: 0,
          endMs: 10,
          confidence: 1,
          evidenceLayers: [identityString],
          version: 1,
        },
      ],
    });

    expect(session.activitySegmentRows?.[0]?.phase).toHaveLength(
      OVER_ANY_IDENTITY_CAP
    );
    expect(session.activitySegmentRows?.[0]?.evidenceLayers[0]).toHaveLength(
      OVER_ANY_IDENTITY_CAP
    );
  });

  it("accepts and preserves over-long span, marker, and throttle strings", () => {
    const session = parsedSession({
      span: { first: identityString, last: identityString },
      markers: [
        {
          kind: "commit",
          x: 0,
          t: identityString,
          label: identityString,
          tl: 0,
        },
      ],
      throttles: [
        { x0: 0, t0: identityString, t1: identityString, durMin: 1, tl: 0 },
      ],
    });

    expect(session.span?.first).toHaveLength(OVER_ANY_IDENTITY_CAP);
    expect(session.span?.last).toHaveLength(OVER_ANY_IDENTITY_CAP);
    expect(session.markers?.[0]?.t).toHaveLength(OVER_ANY_IDENTITY_CAP);
    expect(session.markers?.[0]?.label).toHaveLength(300);
    expect(session.throttles?.[0]?.t0).toHaveLength(OVER_ANY_IDENTITY_CAP);
    expect(session.throttles?.[0]?.t1).toHaveLength(OVER_ANY_IDENTITY_CAP);
  });

  it("accepts and preserves over-long phase and loopback strings", () => {
    const session = parsedSession({
      phases: [
        {
          key: identityString,
          label: identityString,
          dur: identityString,
          cost: identityString,
          cOut: 0,
          cCache: 0,
          cIn: 0,
        },
      ],
      phaseLoopbacks: [
        {
          from: identityString,
          to: identityString,
          label: identityString,
          depth: 1,
        },
      ],
    });

    expect(session.phases?.[0]?.key).toHaveLength(OVER_ANY_IDENTITY_CAP);
    expect(session.phases?.[0]?.label).toHaveLength(OVER_ANY_IDENTITY_CAP);
    expect(session.phases?.[0]?.dur).toHaveLength(OVER_ANY_IDENTITY_CAP);
    expect(session.phases?.[0]?.cost).toHaveLength(OVER_ANY_IDENTITY_CAP);
    expect(session.phaseLoopbacks?.[0]?.from).toHaveLength(
      OVER_ANY_IDENTITY_CAP
    );
    expect(session.phaseLoopbacks?.[0]?.label).toHaveLength(
      OVER_ANY_IDENTITY_CAP
    );
  });

  it("accepts and preserves over-long trace-source strings", () => {
    const session = parsedSession({
      tracePhaseSources: [
        {
          sourceType: SessionTracePhaseSourceType.Explicit,
          phaseKey: traceString,
          label: traceString,
          startedAt: "2026-05-20T17:00:00.000Z",
        },
      ],
      throttleSources: [
        {
          sourceType: SessionTraceThrottleSourceType.ApiError,
          provider: traceString,
          observedAt: "2026-05-20T17:00:00.000Z",
          limitKind: traceString,
          errorCode: traceString,
        },
      ],
      correctionSources: [
        {
          kind: SessionTraceCorrectionSourceKind.ManualRegression,
          observedAt: "2026-05-20T17:00:00.000Z",
          label: traceString,
          sourceType: traceString,
        },
      ],
    });

    expect(session.tracePhaseSources?.[0]?.phaseKey).toHaveLength(
      OVER_TRACE_SOURCE_CAP
    );
    expect(session.tracePhaseSources?.[0]?.label).toHaveLength(
      OVER_TRACE_SOURCE_CAP
    );
    expect(session.throttleSources?.[0]?.provider).toHaveLength(
      OVER_TRACE_SOURCE_CAP
    );
    expect(session.throttleSources?.[0]?.limitKind).toHaveLength(
      OVER_TRACE_SOURCE_CAP
    );
    expect(session.throttleSources?.[0]?.errorCode).toHaveLength(
      OVER_TRACE_SOURCE_CAP
    );
    expect(session.correctionSources?.[0]?.label).toHaveLength(
      OVER_TRACE_SOURCE_CAP
    );
    expect(session.correctionSources?.[0]?.sourceType).toHaveLength(
      OVER_TRACE_SOURCE_CAP
    );
  });

  it("still rejects a trace-source group over the aggregate byte budget", () => {
    const huge = "y".repeat(70_000);

    expect(
      parseWithSessionFields({
        tracePhaseSources: [
          {
            sourceType: SessionTracePhaseSourceType.Explicit,
            phaseKey: huge,
            startedAt: "2026-05-20T17:00:00.000Z",
          },
        ],
      }).ok
    ).toBe(false);
  });
});

describe("ISS-8051: non-indexed component strings carry no length cap", () => {
  it("accepts and preserves an over-long name and truncation reason", () => {
    const result = syncedComponentSchema.safeParse({
      externalId: "skill::my-skill",
      componentKind: "skill",
      name: identityString,
      variantsTruncatedReason: identityString,
    });

    expect(result.success).toBe(true);
    if (!result.success) {
      return;
    }
    expect(result.data.name).toHaveLength(OVER_ANY_IDENTITY_CAP);
    expect(result.data.variantsTruncatedReason).toHaveLength(
      OVER_ANY_IDENTITY_CAP
    );
  });

  it("still rejects an externalId that is empty after trim", () => {
    expect(
      syncedComponentSchema.safeParse({
        externalId: "   ",
        componentKind: "skill",
      }).success
    ).toBe(false);
  });

  it("accepts and preserves over-long definition content on the component", () => {
    const result = syncedComponentSchema.safeParse({
      externalId: "skill::my-skill",
      componentKind: "skill",
      content: contentString,
      contentHash: "a".repeat(64),
    });

    expect(result.success).toBe(true);
    if (!result.success) {
      return;
    }
    expect(result.data.content).toHaveLength(OVER_CONTENT_CAP);
  });

  it("accepts and preserves an over-long variant body", () => {
    const result = syncedComponentSchema.safeParse({
      externalId: "skill::my-skill",
      componentKind: "skill",
      variants: [{ contentHash: "a".repeat(64), content: contentString }],
    });

    expect(result.success).toBe(true);
    if (!result.success) {
      return;
    }
    expect(result.data.variants?.[0]?.content).toHaveLength(OVER_CONTENT_CAP);
  });

  it("still rejects a variant whose contentHash is empty after trim", () => {
    expect(
      syncedComponentSchema.safeParse({
        externalId: "skill::my-skill",
        componentKind: "skill",
        variants: [{ contentHash: "  ", content: "BODY" }],
      }).success
    ).toBe(false);
  });
});

describe("ISS-8201: component index-key fields are admitted at any length", () => {
  it.each([
    ["externalId", { externalId: identityString, componentKind: "skill" }],
    [
      "componentKind",
      { externalId: "skill::x", componentKind: identityString },
    ],
    [
      "componentKey",
      {
        externalId: "skill::x",
        componentKind: "skill",
        componentKey: identityString,
      },
    ],
    [
      "variant contentHash",
      {
        externalId: "skill::x",
        componentKind: "skill",
        variants: [{ contentHash: identityString, content: "BODY" }],
      },
    ],
  ])(
    "admits an over-long %s so the write-side projection can bound it",
    (_field, component) => {
      expect(syncedComponentSchema.safeParse(component).success).toBe(true);
    }
  );

  it("still rejects an identity field that is empty after trim", () => {
    expect(
      syncedComponentSchema.safeParse({
        externalId: "   ",
        componentKind: "skill",
      }).success
    ).toBe(false);
  });

  it("accepts each index-key field at a realistic length", () => {
    expect(
      syncedComponentSchema.safeParse({
        externalId: "skill::my-skill",
        componentKind: "skill",
        componentKey: "my-skill",
        variants: [{ contentHash: "a".repeat(64), content: "BODY" }],
      }).success
    ).toBe(true);
  });
});
