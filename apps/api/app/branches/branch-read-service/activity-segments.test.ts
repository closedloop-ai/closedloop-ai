import type { BranchPageDetail } from "@repo/api/src/types/branch";
import { BranchPhaseAttributionCompletenessReason } from "@repo/api/src/types/branch-phase-attribution";
// biome-ignore lint/performance/noNamespaceImport: Vitest spies on the actual exported tiler.
import * as attribution from "@repo/lib/branches/activity-attribution";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from "vitest";
import {
  BRANCH_ACTIVITY_EVIDENCE_UNAVAILABLE_EVENT,
  branchActivityEvidenceUnavailableThrottle,
} from "@/app/branches/branch-activity-evidence-unavailable-telemetry";
import {
  EmissionRollupCause,
  FIXED_WINDOW_EMISSION_WINDOW_MS,
} from "@/lib/observability/fixed-window-emission-throttle";
import {
  attachBranchActivitySegments,
  attachBranchActivitySegmentsBestEffort,
  SPAN_SPEND_COLUMN_NULL_TYPES,
  SpendRowKind,
} from "./activity-segments";

const mocks = vi.hoisted(() => ({ logError: vi.fn(), logWarn: vi.fn() }));

vi.mock("@repo/observability/log", () => ({
  log: { error: mocks.logError, info: vi.fn(), warn: mocks.logWarn },
}));

/** No row ceiling survives on the evidence read (ISS-14592). */
const ROW_CEILING_PATTERN = /\bLIMIT\b/i;

const ORG_SCOPED_SESSIONS_PATTERN =
  /WITH authorized_sessions AS MATERIALIZED \([\s\S]*?WHERE artifact\.id = ANY\(\?::uuid\[\]\)\s+AND artifact\.organization_id = \?::uuid\s*\)/;

const SPAN_SPEND_ARM_PATTERN =
  /SELECT\s+('[a-z]+' AS "rowKind",[\s\S]*?)\n\s*FROM /g;
const QUOTED_ALIAS_PATTERN = / AS "(\w+)"/g;

describe("attachBranchActivitySegments", () => {
  beforeEach(() => {
    branchActivityEvidenceUnavailableThrottle.clear();
    mocks.logWarn.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("tiles shared Session evidence once and gives every membership the same segments (ISS-11589)", async () => {
    const tile = vi.spyOn(attribution, "attributeBranchSessionActivity");
    const sessions = [session("shared"), session("shared"), session("other")];
    const queryRaw = vi
      .fn()
      .mockResolvedValue([spanRow("shared", 1, 10), spanRow("other", 1, 10)]);
    const reasons = await attachBranchActivitySegments(
      { $queryRaw: queryRaw },
      "org-1",
      sessions
    );
    expect(tile).toHaveBeenCalledTimes(2);
    expect(reasons).toEqual([]);
    expect(sessions[0].activitySegments).toEqual(sessions[1].activitySegments);

    expect(sessions[0].activitySegments).toBe(sessions[1].activitySegments);
    expect(sessions[0].activitySegments).not.toBe(sessions[2].activitySegments);

    expect(queryRaw).toHaveBeenCalledOnce();
    tile.mockRestore();
  });

  it("reports invalid events counted by the census as PricingIncomplete", async () => {
    const reasons = await attachBranchActivitySegments(
      {
        $queryRaw: vi
          .fn()
          .mockResolvedValue([censusRow(1), spanRow("session-1", 0, 10)]),
      },
      "org-1",
      [session("session-1")]
    );
    expect(reasons).toEqual([
      BranchPhaseAttributionCompletenessReason.PricingIncomplete,
    ]);
  });

  it("degrades to missing-segments when the evidence read fails", async () => {
    const reasons = await attachBranchActivitySegmentsBestEffort(
      failingClient(),
      "org-1",
      [session("session-1")]
    );

    expect(reasons).toEqual([
      BranchPhaseAttributionCompletenessReason.MissingActivitySegments,
    ]);
    expect(mocks.logError.mock.calls).toEqual([
      [
        BRANCH_ACTIVITY_EVIDENCE_UNAVAILABLE_EVENT,
        {
          organizationId: "org-1",
          sessionCount: 1,
          errorName: "Error",
          occurrences: 1,
        },
      ],
    ]);
  });

  it("flushes a failed burst's suppressed count on the next read that succeeds", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-01T00:00:00.000Z"));
    const failing = failingClient();
    for (let read = 0; read < 3; read += 1) {
      await attachBranchActivitySegmentsBestEffort(failing, "org-1", [
        session("session-1"),
      ]);
    }
    vi.setSystemTime(Date.now() + FIXED_WINDOW_EMISSION_WINDOW_MS + 1);
    await attachBranchActivitySegmentsBestEffort(
      { $queryRaw: vi.fn().mockResolvedValue([]) },
      "org-1",
      [session("session-1")]
    );

    expect(mocks.logError.mock.calls.map(([, fields]) => fields)).toEqual([
      expect.objectContaining({ occurrences: 1 }),
      {
        organizationId: "org-1",
        occurrences: 2,
        aggregated: true,
        flushedBy: EmissionRollupCause.Expiry,
      },
    ]);
  });

  it("still throws from the undegraded entry point", async () => {
    await expect(
      attachBranchActivitySegments(failingClient(), "org-1", [
        session("session-1"),
      ])
    ).rejects.toThrow("statement timeout");
  });

  it("reads the evidence without a row budget (ISS-14592)", async () => {
    const queryRaw = vi.fn().mockResolvedValue([]);
    await attachBranchActivitySegments({ $queryRaw: queryRaw }, "org-1", [
      session("session-1"),
      session("session-2"),
    ]);

    expect(statementText(queryRaw)).not.toMatch(ROW_CEILING_PATTERN);
  });

  it("selects every column by name and in one order in each arm (ISS-14684)", async () => {
    const queryRaw = vi.fn().mockResolvedValue([]);
    await attachBranchActivitySegments({ $queryRaw: queryRaw }, "org-1", [
      session("session-1"),
    ]);

    const arms = [...statementText(queryRaw).matchAll(SPAN_SPEND_ARM_PATTERN)];
    expect(arms.map((arm) => arm[1]?.slice(1, arm[1].indexOf("'", 1)))).toEqual(
      [SpendRowKind.Spend, SpendRowKind.Census, SpendRowKind.Span]
    );
    for (const arm of arms) {
      const aliases = [...(arm[1] ?? "").matchAll(QUOTED_ALIAS_PATTERN)].map(
        (alias) => alias[1]
      );
      expect(aliases).toEqual(Object.keys(SPAN_SPEND_COLUMN_NULL_TYPES));
    }
  });

  it("scopes both the span and the event arm to the caller's organization", async () => {
    const queryRaw = vi.fn().mockResolvedValue([]);
    await attachBranchActivitySegments({ $queryRaw: queryRaw }, "org-1", [
      session("session-1"),
    ]);

    const statement = statementText(queryRaw);
    expect(statement).toMatch(ORG_SCOPED_SESSIONS_PATTERN);
    for (const alias of ["span", "event"]) {
      expect(statement).toContain(
        `${alias}.agent_session_id = ANY(ARRAY(SELECT session_id FROM authorized_sessions))`
      );
    }

    const values = queryRaw.mock.calls[0][0].values as unknown[];
    expect(values).toContain("org-1");
    expect(values).toContainEqual(["session-1"]);
  });
});

function session(sessionId: string): BranchPageDetail["sessions"][number] {
  return {
    sessionId,
    slug: null,
    name: null,
    harness: "codex",
    startedAt: "2026-08-01T00:00:00.000Z",
    endedAt: "2026-08-01T00:01:00.000Z",
    isPrimary: false,
    estimatedCostUsd: 1,
    inputTokens: 1,
    outputTokens: 1,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    ownerUserName: null,
  };
}

function spanRow(agentSessionId: string, startMs: number, endMs: number) {
  return {
    rowKind: SpendRowKind.Span,
    agentSessionId,
    phase: "implementation",
    startMs,
    endMs,
    confidence: 1,
  };
}

function censusRow(invalidEventCount: number) {
  return {
    rowKind: SpendRowKind.Census,
    agentSessionId: null,
    invalidEventCount,
  };
}

function failingClient() {
  return {
    $queryRaw: vi.fn().mockRejectedValue(new Error("statement timeout")),
  };
}

function statementText(queryRaw: Mock): string {
  return (queryRaw.mock.calls[0][0] as { sql: string }).sql;
}
