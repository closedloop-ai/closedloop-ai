import { BranchLifecycleBoundaryKind } from "@repo/api/src/types/branch";
import { BranchMetricAvailability } from "@repo/api/src/types/branch-metrics";
import {
  BranchPhaseAttributionCompleteness,
  BranchPhaseAttributionCompletenessReason,
} from "@repo/api/src/types/branch-phase-attribution";
import { SessionArtifactLinkKind } from "@repo/api/src/types/session-artifact-link";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async () => {
  const { createDatabaseMockModule } = await import(
    "../../__tests__/fixtures/mock-modules"
  );
  return createDatabaseMockModule({ ChecksStatus: { UNKNOWN: "UNKNOWN" } });
});

vi.mock("@/app/agent-sessions/service", () => ({
  agentSessionsService: { findSessionDetail: vi.fn() },
}));

import { mockActivityAttributionEvents } from "@/__tests__/support/branches/activity-attribution-mock";
import {
  branchId,
  createMockDb,
  makeBranchRow,
  makeCurrentPullRequestDetail,
  makeSessionLink,
  now,
  organizationId,
} from "@/__tests__/support/branches/branch-read-service.test-helpers";
import { mockWithDbCall, mockWithDbTx } from "../../__tests__/utils/db-helpers";
import { branchReadService } from "./branch-read-service";

describe("branchReadService phase attribution", () => {
  let mockDb: ReturnType<typeof createMockDb>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(now);
    mockDb = createMockDb();
    mockWithDbCall(mockDb);
    mockWithDbTx(mockDb);
    mockDb.commitDetail.findMany.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("degrades an untimestamped lifecycle event without emitting an unknown phase", async () => {
    mockDb.artifact.findFirst.mockResolvedValue(makeBranchRow());
    mockDb.artifactLink.findMany
      .mockResolvedValueOnce([
        makeSessionLink(branchId, "s1", "1.00", null, {
          linkKind: SessionArtifactLinkKind.SessionBranch,
          branchLifecycleEvents: [{ kind: "future_lifecycle_kind" }],
        }),
      ])
      .mockResolvedValueOnce([{ sourceId: "s1", targetId: branchId }]);
    mockDb.agentSessionActivitySegment.findMany.mockResolvedValue([
      {
        agentSessionId: "s1",
        phase: "plan",
        startMs: Date.parse("2026-07-03T05:00:00.000Z"),
        endMs: Date.parse("2026-07-03T05:01:30.000Z"),
        confidence: 0.9,
      },
    ]);

    const detail = await branchReadService.getBranchDetail(
      organizationId,
      branchId
    );

    expect(detail?.lifecyclePhaseStacks).toBeUndefined();
    expect(detail?.phaseAttribution?.coverage).toEqual({
      completeness: BranchPhaseAttributionCompleteness.Unavailable,
      reason: BranchPhaseAttributionCompletenessReason.MalformedEvidence,
    });
  });
  it("compacts event evidence only after computing the detail cost metrics", async () => {
    const pullRequest = makeCurrentPullRequestDetail({
      githubCreatedAt: new Date("2026-07-03T05:02:00.000Z"),
    });
    mockDb.artifact.findFirst.mockResolvedValue(
      makeBranchRow({
        currentPullRequestDetail: pullRequest,
        pullRequestDetails: [pullRequest],
      })
    );
    mockDb.artifactLink.findMany
      .mockResolvedValueOnce([
        makeSessionLink(branchId, "s1", "1.00", null, {
          linkKind: SessionArtifactLinkKind.SessionBranch,
          branchLifecycleEvents: [
            {
              kind: BranchLifecycleBoundaryKind.BranchWrite,
              observedAt: "2026-07-03T05:00:01.000Z",
              evidenceId: "branch-write",
            },
          ],
        }),
      ])
      .mockResolvedValueOnce([{ sourceId: "s1", targetId: branchId }]);
    const startMs = Date.parse("2026-07-03T05:00:00.000Z");
    mockDb.agentSessionActivitySegment.findMany.mockResolvedValue([
      {
        agentSessionId: "s1",
        phase: "implement",
        startMs,
        endMs: startMs + 60_000,
        confidence: 0.9,
      },
    ]);
    mockActivityAttributionEvents(mockDb, [
      {
        agentSessionId: "s1",
        externalEventId: "priced-event",
        eventCreatedAt: new Date(startMs + 1000),
        estimatedCost: "1.00",
        inputTokens: 10n,
        outputTokens: 20n,
        cacheReadTokens: 30n,
        cacheWriteTokens: 40n,
      },
    ]);

    const detail = await branchReadService.getBranchDetail(
      organizationId,
      branchId
    );

    expect(detail?.sessions[0]?.activitySegments).toEqual([
      {
        phase: "implement",
        startMs,
        endMs: startMs + 60_000,
        confidence: 0.9,
        costUsd: 1,
        inputTokens: 10,
        outputTokens: 20,
        cacheReadTokens: 30,
        cacheWriteTokens: 40,
      },
    ]);
    expect(detail?.phaseAttribution?.segments).toHaveLength(1);
    expect(detail?.phaseAttribution?.segments[0]).not.toHaveProperty(
      "costEvents"
    );
    expect(
      detail?.canonicalProjection?.detail?.phaseAttribution?.segments
    ).toEqual(detail?.phaseAttribution?.segments);
    expect(detail?.canonicalMetrics?.phaseCostUsd.build).toEqual({
      state: BranchMetricAvailability.Complete,
      value: 1,
    });
  });
});
