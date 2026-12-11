import {
  ClaudeCodeTranscriptAttribution,
  DESKTOP_CLAUDE_CODE_TELEMETRY_SYNC_PROTOCOL_VERSION,
  DesktopClaudeCodeTelemetrySyncAckReason,
} from "@repo/api/src/types/desktop-claude-code-telemetry-sync";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeComputeTarget } from "@/__tests__/support/compute-targets/compute-target.test-fixtures";
import { computeTargetsService } from "@/app/compute-targets/service";
import { desktopClaudeCodeTelemetrySyncService } from "./service";

vi.mock("@/app/compute-targets/service", () => ({
  computeTargetsService: { findOwnedDeviceById: vi.fn() },
}));

const mockWithDb = vi.hoisted(() =>
  vi.fn<(fn: (client: unknown) => unknown) => unknown>()
);

vi.mock("@repo/database", () => ({ withDb: mockWithDb }));

const ORG_ID = "org-1";
const TARGET_ID = "target-1";
const USER_ID = "user-1";
const ARTIFACT_ID = "11111111-2222-4333-8444-555555555555";

type UpsertCall = {
  where: unknown;
  create: Record<string, unknown>;
  update?: Record<string, unknown>;
};

type BreakdownRecorder = {
  ops: string[];
  rows: Record<string, unknown>[];
  updates: (Record<string, unknown> | undefined)[];
  deletes: Record<string, unknown>[];
};

function breakdownRecorder(): {
  recorder: BreakdownRecorder;
  table: Record<string, unknown>;
} {
  const recorder: BreakdownRecorder = {
    ops: [],
    rows: [],
    updates: [],
    deletes: [],
  };
  const table = {
    upsert: vi.fn((call: UpsertCall) => {
      recorder.ops.push("upsert");
      recorder.rows.push(call.create);
      recorder.updates.push(call.update);
      return Promise.resolve({ id: "row-1" });
    }),
    deleteMany: vi.fn((call: { where: Record<string, unknown> }) => {
      recorder.ops.push("deleteMany");
      recorder.deletes.push(call.where);
      return Promise.resolve({ count: 0 });
    }),
  };
  return { recorder, table };
}

function fakeDb(options: { sessionFound: boolean }) {
  const telemetryUpserts: UpsertCall[] = [];
  const dropUpserts: UpsertCall[] = [];
  const componentRows: Record<string, unknown>[] = [];
  const componentUpdates: Record<string, unknown>[] = [];
  const componentOps: string[] = [];
  const activeTime = breakdownRecorder();
  const linesOfCode = breakdownRecorder();
  const plugins = breakdownRecorder();
  const db = {
    sessionDetail: {
      findUnique: vi.fn(() =>
        Promise.resolve(
          options.sessionFound ? { artifactId: ARTIFACT_ID } : null
        )
      ),
    },
    claudeCodeSessionTelemetry: {
      upsert: vi.fn((call: UpsertCall) => {
        telemetryUpserts.push(call);
        return Promise.resolve();
      }),
    },
    claudeCodeComponentTelemetry: {
      deleteMany: vi.fn(() => {
        componentOps.push("deleteMany");
        return Promise.resolve({ count: 0 });
      }),
      upsert: vi.fn(
        (call: {
          create: Record<string, unknown>;
          update: Record<string, unknown>;
        }) => {
          componentOps.push("upsert");
          componentRows.push(call.create);
          componentUpdates.push(call.update);
          return Promise.resolve({ id: "component-1" });
        }
      ),
    },
    claudeCodeSignalDropCounter: {
      upsert: vi.fn((call: UpsertCall) => {
        dropUpserts.push(call);
        return Promise.resolve();
      }),
    },
    claudeCodeActiveTimeTelemetry: activeTime.table,
    claudeCodeLinesOfCodeTelemetry: linesOfCode.table,
    claudeCodePluginTelemetry: plugins.table,
  };
  mockWithDb.mockImplementation((fn) => fn(db));
  return {
    db,
    telemetryUpserts,
    dropUpserts,
    componentRows,
    componentUpdates,
    componentOps,
    activeTime: activeTime.recorder,
    linesOfCode: linesOfCode.recorder,
    plugins: plugins.recorder,
  };
}

function currentBuildPayload() {
  return {
    protocolVersion: 1,
    session: {
      externalSessionId: "session-abc",
      harness: "claude",
      costEventCount: 12,
      apiRequestCount: 0,
      costEventUsd: "1.250000",
      apiRequestCostUsdMicros: "1250000",
      components: [
        {
          attributionKey: "skill:frankenstein",
          attributionSource: "otel",
          skillName: "frankenstein",
          costEventCount: 12,
          costUsd: "1.250000",
        },
      ],
    },
    dropCounters: [
      {
        harness: "claude",
        reason: "normalizer_unusable",
        droppedCount: "7",
        firstObservedAt: "2026-09-20T00:00:00.000Z",
        lastObservedAt: "2026-09-21T00:00:00.000Z",
      },
    ],
  };
}

function sync(rawBody: unknown) {
  return desktopClaudeCodeTelemetrySyncService.sync({
    clerkUserId: null,
    computeTargetId: TARGET_ID,
    organizationId: ORG_ID,
    rawBody,
    userId: USER_ID,
  });
}

describe("desktopClaudeCodeTelemetrySyncService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(computeTargetsService.findOwnedDeviceById).mockResolvedValue(
      makeComputeTarget({
        id: TARGET_ID,
        organizationId: ORG_ID,
        userId: USER_ID,
      })
    );
  });

  it("persists the rollup, its components and the drop counters", async () => {
    const { telemetryUpserts, dropUpserts, componentRows, componentOps } =
      fakeDb({ sessionFound: true });

    const result = await sync(currentBuildPayload());

    expect(result.ok).toBe(true);
    expect(telemetryUpserts).toHaveLength(1);
    expect(componentRows[0]).toMatchObject({ skillName: "frankenstein" });
    expect(componentOps).toEqual(["upsert", "deleteMany"]);
    expect(dropUpserts[0]?.create).toMatchObject({
      reason: "normalizer_unusable",
      droppedCount: 7n,
    });
  });

  it("stores an omitted count as null, and a present zero as zero", async () => {
    const { telemetryUpserts } = fakeDb({ sessionFound: true });

    await sync(currentBuildPayload());

    expect(telemetryUpserts[0]?.create).toMatchObject({
      apiRequestCount: 0,
      llmRequestCount: null,
    });
  });

  it("answers a newer protocol version retryably, never as a validation failure", async () => {
    fakeDb({ sessionFound: true });

    const result = await sync({
      ...currentBuildPayload(),
      protocolVersion: 99,
    });

    expect(result.ok).toBe(false);
    expect(result.ok ? null : result.error.reason).toBe(
      DesktopClaudeCodeTelemetrySyncAckReason.ProtocolUnsupported
    );
  });

  it("accepts a newer desktop's unknown keys instead of rejecting the payload", async () => {
    const { telemetryUpserts } = fakeDb({ sessionFound: true });
    const payload = currentBuildPayload();

    const result = await sync({
      ...payload,
      unknownEnvelopeField: "from a newer build",
      session: { ...payload.session, unknownSessionField: 1 },
    });

    expect(result.ok).toBe(true);
    expect(telemetryUpserts).toHaveLength(1);
  });

  it("records the drop counters even when the session has not synced yet", async () => {
    const { dropUpserts, telemetryUpserts } = fakeDb({ sessionFound: false });

    const result = await sync(currentBuildPayload());

    expect(result.ok && result.value.accepted).toBe(false);
    expect(result.ok ? result.value.reason : null).toBe(
      DesktopClaudeCodeTelemetrySyncAckReason.SessionNotFound
    );
    expect(telemetryUpserts).toHaveLength(0);
    expect(dropUpserts).toHaveLength(1);
  });

  it("accepts a counters-only delivery and never looks for a session", async () => {
    const { db, telemetryUpserts, dropUpserts } = fakeDb({
      sessionFound: true,
    });

    const result = await sync({
      protocolVersion: 1,
      dropCounters: currentBuildPayload().dropCounters,
    });

    expect(result.ok).toBe(true);
    expect(result.ok && result.value.accepted).toBe(true);
    expect(result.ok && result.value.dropCountersRecorded).toBe(1);
    expect(result.ok && result.value.externalSessionId).toBeUndefined();
    expect(dropUpserts).toHaveLength(1);
    expect(telemetryUpserts).toHaveLength(0);
    expect(db.sessionDetail.findUnique).not.toHaveBeenCalled();
  });

  it("refuses an envelope that names neither a session nor a counter", async () => {
    const { dropUpserts, telemetryUpserts } = fakeDb({ sessionFound: true });

    const result = await sync({ protocolVersion: 1, dropCounters: [] });

    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.reason).toBe(
      DesktopClaudeCodeTelemetrySyncAckReason.ValidationFailed
    );
    expect(dropUpserts).toHaveLength(0);
    expect(telemetryUpserts).toHaveLength(0);
  });

  it("skips a drop counter whose window cannot be read", async () => {
    const { dropUpserts } = fakeDb({ sessionFound: true });
    const payload = currentBuildPayload();

    const result = await sync({
      ...payload,
      dropCounters: [
        { ...payload.dropCounters[0], firstObservedAt: "not-a-date" },
      ],
    });

    expect(result.ok).toBe(true);
    expect(dropUpserts).toHaveLength(0);
    expect(result.ok ? result.value.dropCountersRecorded : null).toBe(0);
  });

  it.each([
    ["a word", "not-a-number"],
    ["an exponent form", "1e-8"],
    ["a negative amount", "-1.000000"],
    ["more integer digits than the column holds", "123456789.000000"],
    ["more fractional digits than the column holds", "1.0000001"],
  ])(
    "refuses %s in a cost field as a validation failure, not an ingestion error",
    async (_label, costEventUsd) => {
      fakeDb({ sessionFound: true });

      const payload = currentBuildPayload();
      const result = await sync({
        ...payload,
        session: { ...payload.session, costEventUsd },
      });

      expect(result.ok).toBe(false);
      expect(result.ok === false && result.error.reason).toBe(
        DesktopClaudeCodeTelemetrySyncAckReason.ValidationFailed
      );
    }
  );

  it("persists the two value-bearing breakdowns and clears only their complement", async () => {
    const { telemetryUpserts, activeTime, linesOfCode } = fakeDb({
      sessionFound: true,
    });
    const payload = currentBuildPayload();

    const result = await sync({
      ...payload,
      session: {
        ...payload.session,
        activeTime: [{ activityType: "user", seconds: "90.000" }],
        linesOfCode: [
          { model: "sonnet", changeType: "added", lineCount: "412" },
        ],
        identity: { appVersion: "1.2.3", terminalType: "iTerm.app" },
      },
    });

    expect(result.ok).toBe(true);
    expect(activeTime.rows[0]).toMatchObject({
      activityType: "user",
      seconds: "90.000",
    });
    expect(linesOfCode.rows[0]).toMatchObject({
      model: "sonnet",
      changeType: "added",
      lineCount: 412n,
    });
    expect(activeTime.ops).toEqual(["upsert", "deleteMany"]);
    expect(linesOfCode.ops).toEqual(["upsert", "deleteMany"]);
    expect(linesOfCode.deletes[0]).toMatchObject({
      NOT: [{ model: "sonnet", changeType: "added" }],
    });
    expect(telemetryUpserts[0]?.create).toMatchObject({
      activeTimeRecorded: true,
      linesOfCodeRecorded: true,
      identityRecorded: true,
      identityAppVersion: "1.2.3",
    });
  });

  it("skips the complement delete when the producer flagged a breakdown truncated", async () => {
    const { activeTime } = fakeDb({ sessionFound: true });
    const payload = currentBuildPayload();

    const result = await sync({
      ...payload,
      session: {
        ...payload.session,
        activeTime: [{ activityType: "user", seconds: "90.000" }],
        activeTimeTruncated: true,
      },
    });

    expect(result.ok).toBe(true);
    expect(activeTime.ops).toEqual(["upsert"]);
  });

  it("writes no recorded or truncated flag for a family the payload omitted", async () => {
    const { telemetryUpserts, activeTime, linesOfCode } = fakeDb({
      sessionFound: true,
    });

    const result = await sync(currentBuildPayload());

    expect(result.ok).toBe(true);
    const update = telemetryUpserts[0]?.update ?? {};
    for (const column of [
      "activeTimeRecorded",
      "activeTimeTruncated",
      "linesOfCodeRecorded",
      "linesOfCodeTruncated",
      "identityRecorded",
      "identityAppVersion",
    ]) {
      expect(Object.hasOwn(update, column)).toBe(false);
    }
    expect(activeTime.ops).toEqual([]);
    expect(linesOfCode.ops).toEqual([]);
  });

  it("clears a breakdown only for a PRESENT empty array, which is a measurement", async () => {
    const { telemetryUpserts, activeTime } = fakeDb({ sessionFound: true });
    const payload = currentBuildPayload();

    const result = await sync({
      ...payload,
      session: { ...payload.session, activeTime: [] },
    });

    expect(result.ok).toBe(true);
    expect(activeTime.ops).toEqual(["deleteMany"]);
    expect(telemetryUpserts[0]?.update).toMatchObject({
      activeTimeRecorded: true,
    });
  });

  it("refuses a line count past the BIGINT column range as a validation failure", async () => {
    fakeDb({ sessionFound: true });
    const payload = currentBuildPayload();

    const result = await sync({
      ...payload,
      session: {
        ...payload.session,
        linesOfCode: [
          {
            model: "sonnet",
            changeType: "added",
            lineCount: "9223372036854775808",
          },
        ],
      },
    });

    expect(result.ok).toBe(false);
    expect(result.ok === false && result.error.reason).toBe(
      DesktopClaudeCodeTelemetrySyncAckReason.ValidationFailed
    );
  });

  it("ISS-14302: persists harness plugin identities and the per-component evidence", async () => {
    const { telemetryUpserts, componentRows, plugins } = fakeDb({
      sessionFound: true,
    });
    const payload = currentBuildPayload();

    const result = await sync({
      ...payload,
      protocolVersion: DESKTOP_CLAUDE_CODE_TELEMETRY_SYNC_PROTOCOL_VERSION,
      session: {
        ...payload.session,
        components: [
          {
            ...payload.session.components[0],
            marketplaceName: "claude-plugins-official",
            agentTranscriptAttribution: ClaudeCodeTranscriptAttribution.Seated,
            skillTranscriptAttribution:
              ClaudeCodeTranscriptAttribution.Unmatched,
          },
        ],
        plugins: [
          {
            pluginKey: "k-1",
            pluginName: "frankenstein",
            pluginVersion: "2.4.0",
            marketplaceName: "claude-plugins-official",
          },
          { pluginKey: "k-2", pluginName: "third-party" },
        ],
      },
    });

    expect(result.ok && result.value.accepted).toBe(true);
    expect(componentRows[0]).toMatchObject({
      marketplaceName: "claude-plugins-official",
      agentTranscriptAttribution: "seated",
      skillTranscriptAttribution: "unmatched",
    });
    expect(plugins.rows).toEqual([
      {
        artifactId: ARTIFACT_ID,
        pluginKey: "k-1",
        pluginName: "frankenstein",
        pluginVersion: "2.4.0",
        marketplaceName: "claude-plugins-official",
      },
      {
        artifactId: ARTIFACT_ID,
        pluginKey: "k-2",
        pluginName: "third-party",
        pluginVersion: null,
        marketplaceName: null,
      },
    ]);
    expect(plugins.ops).toEqual(["upsert", "upsert", "deleteMany"]);
    expect(plugins.deletes[0]).toMatchObject({
      artifactId: ARTIFACT_ID,
      pluginKey: { notIn: ["k-1", "k-2"] },
    });
    expect(telemetryUpserts[0]?.update).toMatchObject({
      pluginsRecorded: true,
      pluginsTruncated: false,
    });
  });

  it("ISS-14302: an old-shape payload still syncs and leaves plugin and provenance state untouched", async () => {
    const { telemetryUpserts, componentUpdates, plugins } = fakeDb({
      sessionFound: true,
    });

    const result = await sync({ ...currentBuildPayload(), protocolVersion: 2 });

    expect(result.ok && result.value.accepted).toBe(true);
    expect(plugins.ops).toEqual([]);
    const update = telemetryUpserts[0]?.update ?? {};
    expect(Object.hasOwn(update, "pluginsRecorded")).toBe(false);
    expect(Object.hasOwn(update, "pluginsTruncated")).toBe(false);
    for (const key of [
      "marketplaceName",
      "agentTranscriptAttribution",
      "skillTranscriptAttribution",
    ]) {
      expect(Object.hasOwn(componentUpdates[0] ?? {}, key)).toBe(false);
    }
  });

  it("ISS-14302: malformed plugin and verdict values degrade instead of rejecting the batch", async () => {
    const { telemetryUpserts, componentRows, plugins } = fakeDb({
      sessionFound: true,
    });
    const payload = currentBuildPayload();

    const result = await sync({
      ...payload,
      protocolVersion: DESKTOP_CLAUDE_CODE_TELEMETRY_SYNC_PROTOCOL_VERSION,
      session: {
        ...payload.session,
        components: [
          {
            ...payload.session.components[0],
            marketplaceName: "x".repeat(10_000),
            agentTranscriptAttribution: 7,
          },
        ],
        plugins: [
          { pluginKey: "k-1", pluginVersion: { major: 2 } },
          { pluginName: "no-key" },
        ],
      },
    });

    expect(result.ok && result.value.accepted).toBe(true);
    expect(componentRows[0]).toMatchObject({ skillName: "frankenstein" });
    expect(Object.hasOwn(componentRows[0] ?? {}, "marketplaceName")).toBe(
      false
    );
    expect(
      Object.hasOwn(componentRows[0] ?? {}, "agentTranscriptAttribution")
    ).toBe(false);
    expect(plugins.rows).toEqual([
      {
        artifactId: ARTIFACT_ID,
        pluginKey: "k-1",
        pluginName: null,
        pluginVersion: null,
        marketplaceName: null,
      },
    ]);
    expect(plugins.ops).toEqual(["upsert"]);
    expect(telemetryUpserts[0]?.update).toMatchObject({
      pluginsRecorded: true,
      pluginsTruncated: true,
    });
  });

  it("ISS-14302: a redelivery with a malformed plugin version keeps the stored version", async () => {
    const { plugins } = fakeDb({ sessionFound: true });
    const payload = currentBuildPayload();
    const deliver = (pluginVersion: unknown) =>
      sync({
        ...payload,
        protocolVersion: DESKTOP_CLAUDE_CODE_TELEMETRY_SYNC_PROTOCOL_VERSION,
        session: {
          ...payload.session,
          plugins: [
            {
              pluginKey: "k-1",
              pluginName: "frankenstein",
              pluginVersion,
              marketplaceName: "claude-plugins-official",
            },
          ],
        },
      });

    await deliver("1.2.0");
    const redelivered = await deliver({ major: 2 });

    expect(redelivered.ok && redelivered.value.accepted).toBe(true);
    expect(plugins.updates[0]).toMatchObject({ pluginVersion: "1.2.0" });
    expect(plugins.updates[1]).toMatchObject({
      pluginName: "frankenstein",
      marketplaceName: "claude-plugins-official",
    });
    expect(Object.hasOwn(plugins.updates[1] ?? {}, "pluginVersion")).toBe(
      false
    );
  });

  it("ISS-14302: a malformed truncation flag reads as truncated, so no stored plugin is deleted", async () => {
    const { telemetryUpserts, plugins } = fakeDb({ sessionFound: true });
    const payload = currentBuildPayload();

    const result = await sync({
      ...payload,
      protocolVersion: DESKTOP_CLAUDE_CODE_TELEMETRY_SYNC_PROTOCOL_VERSION,
      session: {
        ...payload.session,
        plugins: [{ pluginKey: "k-1", pluginName: "frankenstein" }],
        pluginsTruncated: "true",
      },
    });

    expect(result.ok && result.value.accepted).toBe(true);
    expect(plugins.ops).toEqual(["upsert"]);
    expect(telemetryUpserts[0]?.update).toMatchObject({
      pluginsRecorded: true,
      pluginsTruncated: true,
    });
  });

  it("ISS-14302: a plugins field that is not an array reads as omitted", async () => {
    const { telemetryUpserts, plugins } = fakeDb({ sessionFound: true });
    const payload = currentBuildPayload();

    const result = await sync({
      ...payload,
      session: { ...payload.session, plugins: "not-an-array" },
    });

    expect(result.ok && result.value.accepted).toBe(true);
    expect(plugins.ops).toEqual([]);
    expect(
      Object.hasOwn(telemetryUpserts[0]?.update ?? {}, "pluginsRecorded")
    ).toBe(false);
  });

  it("never persists a harness account id the payload carries", async () => {
    const { telemetryUpserts } = fakeDb({ sessionFound: true });
    const payload = currentBuildPayload();

    const result = await sync({
      ...payload,
      session: {
        ...payload.session,
        identity: {
          appVersion: "1.2.3",
          userAccountUuid: "acct-uuid",
          userAccountId: "acct-id",
        },
      },
    });

    expect(result.ok && result.value.accepted).toBe(true);
    const written = JSON.stringify(telemetryUpserts[0], (_key, value) =>
      typeof value === "bigint" ? value.toString() : value
    );
    expect(written).not.toContain("acct-uuid");
    expect(written).not.toContain("acct-id");
  });
});
