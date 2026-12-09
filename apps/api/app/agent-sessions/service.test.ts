import type { TurnItem } from "@repo/api/src/types/agent-session";
import { SESSION_DETAIL_EVENT_MAX_ROWS } from "@repo/api/src/types/agent-session-detail-limits";
import {
  TranscriptAvailability,
  TranscriptUploadStatus,
} from "@repo/api/src/types/desktop-transcripts";
import { PullRequestState } from "@repo/api/src/types/document";
import {
  SessionArtifactLinkKind,
  SessionPrRelationType,
} from "@repo/api/src/types/session-artifact-link";
import { TranscriptDisposition } from "@repo/api/src/types/transcript-disposition-constants";
import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildSessionDetailRecord,
  installDb,
  SESSION_STARTED_AT,
  SESSION_UPDATED_AT,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import {
  queryRawWithTokenEventBuckets,
  tokenEventBucketRows,
} from "@/__tests__/support/agent-sessions/token-event-buckets.test-fixtures";
import { agentSessionsService } from "./service";

vi.mock("@repo/database", async () => {
  const { databaseModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return databaseModuleMock();
});

vi.mock("@repo/observability/telemetry/metrics", async () => {
  const { telemetryModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return telemetryModuleMock();
});

describe("agentSessionsService", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("enriches the detail with per-file transcript availability summaries", async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        fileKey: "main",
        uploadStatus: TranscriptUploadStatus.Uploaded,
        computeTargetId: "target-1",
        externalSessionId: "external-session-1",
        uploadedAt: SESSION_UPDATED_AT,
        lastObservedAt: SESSION_UPDATED_AT,
      },
      {
        fileKey: "subagent:a",
        uploadStatus: TranscriptUploadStatus.Pending,
        computeTargetId: "target-1",
        externalSessionId: "external-session-1",
        uploadedAt: null,
        lastObservedAt: SESSION_STARTED_AT,
      },
    ]);
    installDb({
      sessionDetail: {
        findFirst: vi.fn().mockResolvedValue(buildSessionDetailRecord()),
      },
      sessionTranscript: { findMany },
    });

    const result = await agentSessionsService.findSessionDetail({
      id: "session-1",
      organizationId: "org-1",
    });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          organizationId: "org-1",
          OR: [
            {
              computeTargetId: "target-1",
              externalSessionId: "external-session-1",
            },
          ],
        },
      })
    );
    expect(result?.transcripts).toEqual([
      {
        fileKey: "main",
        availability: TranscriptAvailability.Available,
        uploadedAt: SESSION_UPDATED_AT.toISOString(),
        permanentFailureReason: null,
      },
      {
        fileKey: "subagent:a",
        availability: TranscriptAvailability.UploadPending,
        uploadedAt: null,
        permanentFailureReason: null,
      },
    ]);
  });
  it("synthesizes a missing main summary when the session has only subagent transcripts", async () => {
    installDb({
      sessionDetail: {
        findFirst: vi.fn().mockResolvedValue(buildSessionDetailRecord()),
      },
      sessionTranscript: {
        findMany: vi.fn().mockResolvedValue([
          {
            fileKey: "subagent:a",
            uploadStatus: TranscriptUploadStatus.Uploaded,
            computeTargetId: "target-1",
            externalSessionId: "external-session-1",
            uploadedAt: SESSION_UPDATED_AT,
            lastObservedAt: SESSION_UPDATED_AT,
          },
        ]),
      },
    });

    const result = await agentSessionsService.findSessionDetail({
      id: "session-1",
      organizationId: "org-1",
    });

    expect(result?.transcripts).toEqual([
      {
        fileKey: "main",
        availability: TranscriptAvailability.Missing,
        uploadedAt: null,
        permanentFailureReason: null,
      },
      {
        fileKey: "subagent:a",
        availability: TranscriptAvailability.Available,
        uploadedAt: SESSION_UPDATED_AT.toISOString(),
        permanentFailureReason: null,
      },
    ]);
  });

  it("serves lastSyncedAt, per-target lastAgentSessionSyncAt, and a syncing disposition while the main transcript uploads", async () => {
    installDb({
      sessionDetail: {
        findFirst: vi.fn().mockResolvedValue(buildSessionDetailRecord()),
      },
      sessionTranscript: {
        findMany: vi.fn().mockResolvedValue([
          {
            fileKey: "main",
            uploadStatus: TranscriptUploadStatus.Uploading,
            computeTargetId: "target-1",
            externalSessionId: "external-session-1",
            uploadedAt: null,
            lastObservedAt: SESSION_STARTED_AT,
          },
        ]),
      },
    });

    const result = await agentSessionsService.findSessionDetail({
      id: "session-1",
      organizationId: "org-1",
    });

    expect(result?.lastSyncedAt).toEqual(SESSION_UPDATED_AT);
    expect(result?.computeTarget.lastAgentSessionSyncAt).toEqual(
      SESSION_UPDATED_AT
    );
    expect(result?.transcriptDisposition).toBe(TranscriptDisposition.Syncing);
  });

  it("serves a synced disposition when the main transcript is uploaded and current", async () => {
    installDb({
      sessionDetail: {
        findFirst: vi.fn().mockResolvedValue(buildSessionDetailRecord()),
      },
      sessionTranscript: {
        findMany: vi.fn().mockResolvedValue([
          {
            fileKey: "main",
            uploadStatus: TranscriptUploadStatus.Uploaded,
            computeTargetId: "target-1",
            externalSessionId: "external-session-1",
            uploadedAt: SESSION_UPDATED_AT,
            lastObservedAt: SESSION_UPDATED_AT,
          },
        ]),
      },
    });

    const result = await agentSessionsService.findSessionDetail({
      id: "session-1",
      organizationId: "org-1",
    });

    expect(result?.transcriptDisposition).toBe(TranscriptDisposition.Synced);
  });

  it("maps a failed main upload to failedTransient (permanent is deferred to FEA-3476)", async () => {
    installDb({
      sessionDetail: {
        findFirst: vi.fn().mockResolvedValue(buildSessionDetailRecord()),
      },
      sessionTranscript: {
        findMany: vi.fn().mockResolvedValue([
          {
            fileKey: "main",
            uploadStatus: TranscriptUploadStatus.Failed,
            computeTargetId: "target-1",
            externalSessionId: "external-session-1",
            uploadedAt: null,
            lastObservedAt: SESSION_STARTED_AT,
          },
        ]),
      },
    });

    const result = await agentSessionsService.findSessionDetail({
      id: "session-1",
      organizationId: "org-1",
    });

    expect(result?.transcriptDisposition).toBe(
      TranscriptDisposition.FailedTransient
    );
  });

  it("ISS-9884: serves the terminal skip reason beside the detail verdict", async () => {
    installDb({
      sessionDetail: {
        findFirst: vi.fn().mockResolvedValue(buildSessionDetailRecord()),
      },
      sessionTranscript: {
        findMany: vi.fn().mockResolvedValue([
          {
            fileKey: "main",
            uploadStatus: TranscriptUploadStatus.Skipped,
            computeTargetId: "target-1",
            externalSessionId: "external-session-1",
            uploadedAt: null,
            lastObservedAt: SESSION_STARTED_AT,
            permanentFailureReason: TranscriptSkipReason.EnvironmentUnavailable,
          },
        ]),
      },
    });

    const result = await agentSessionsService.findSessionDetail({
      id: "session-1",
      organizationId: "org-1",
    });

    expect(result?.transcriptDisposition).toBe(
      TranscriptDisposition.FailedTransient
    );
    expect(result?.transcriptDispositionReason).toBe(
      TranscriptSkipReason.EnvironmentUnavailable
    );
  });

  it("ISS-9884: omits the reason key when no terminal skip produced the verdict", async () => {
    installDb({
      sessionDetail: {
        findFirst: vi.fn().mockResolvedValue(buildSessionDetailRecord()),
      },
      sessionTranscript: {
        findMany: vi.fn().mockResolvedValue([
          {
            fileKey: "main",
            uploadStatus: TranscriptUploadStatus.Failed,
            computeTargetId: "target-1",
            externalSessionId: "external-session-1",
            uploadedAt: null,
            lastObservedAt: SESSION_STARTED_AT,
            permanentFailureReason: TranscriptSkipReason.EnvironmentUnavailable,
          },
        ]),
      },
    });

    const result = await agentSessionsService.findSessionDetail({
      id: "session-1",
      organizationId: "org-1",
    });

    expect(result).not.toHaveProperty("transcriptDispositionReason");
  });

  it("threads synced token events into per-turn cost + cumulative spend (FEA-3461)", async () => {
    const promptAt = new Date("2026-01-01T00:00:00.000Z");
    const toolAt = new Date("2026-01-01T00:05:00.000Z");
    const tokenEventAt = new Date("2026-01-01T00:10:00.000Z");

    installDb({
      sessionDetail: {
        findFirst: vi.fn().mockResolvedValue(
          buildSessionDetailRecord({
            events: [
              {
                externalEventId: "prompt-1",
                agentExternalId: null,
                eventType: "user_prompt",
                toolName: null,
                eventCreatedAt: promptAt,
              },
              {
                externalEventId: "tool-1",
                agentExternalId: null,
                eventType: "tool_use",
                toolName: "Bash",
                eventCreatedAt: toolAt,
              },
            ],
          })
        ),
      },
      sessionTranscript: { findMany: vi.fn().mockResolvedValue([]) },
      // Per-event cost point that attributeTokenEventCosts assigns to the last
      // cost-bearing item before its timestamp (the Bash tools turn).
      $queryRaw: queryRawWithTokenEventBuckets(
        tokenEventBucketRows("session-1", [
          { eventCreatedAt: tokenEventAt, estimatedCost: 0.05 },
        ])
      ),
    });

    const result = await agentSessionsService.findSessionDetail({
      id: "session-1",
      organizationId: "org-1",
    });

    const toolsTurn = result?.turnItems?.find((item) => item.type === "tools");
    expect(toolsTurn).toBeDefined();
    expect((toolsTurn as { costDelta?: number }).costDelta).toBe(0.05);
    expect((toolsTurn as { cum?: number }).cum).toBe(0.05);
  });

  describe("whole-session cost (ISS-7176)", () => {
    it("reads the STORED ROLLUP even when a complete token-event stream disagrees", async () => {
      const eventAt = new Date("2026-01-01T00:10:00.000Z");
      installDb({
        sessionDetail: {
          findFirst: vi.fn().mockResolvedValue(
            buildSessionDetailRecord({
              inputTokens: 10,
              outputTokens: 5,
            })
          ),
        },
        sessionTranscript: { findMany: vi.fn().mockResolvedValue([]) },
        $queryRaw: queryRawWithTokenEventBuckets(
          tokenEventBucketRows("session-1", disagreeingStream(eventAt))
        ),
      });

      const result = await agentSessionsService.findSessionDetail({
        id: "session-1",
        organizationId: "org-1",
      });

      expect(result?.estimatedCost).toBe(1.25);
      expect(result?.cost).toBe("$1.25");
    });

    it("reads the same rollup when no token events exist at all", async () => {
      installDb({
        sessionDetail: {
          findFirst: vi.fn().mockResolvedValue(buildSessionDetailRecord()),
        },
        sessionTranscript: { findMany: vi.fn().mockResolvedValue([]) },
      });

      const result = await agentSessionsService.findSessionDetail({
        id: "session-1",
        organizationId: "org-1",
      });

      expect(result?.estimatedCost).toBe(1.25);
      expect(result?.cost).toBe("$1.25");
    });
  });

  describe("detail LOC/$ override counts merged authored PRs only (FEA-4378 / ISS-9964)", () => {
    function installOpenAuthoredPrDetailSession() {
      const eventAt = new Date("2026-01-01T00:10:00.000Z");
      const authoredPrLink = {
        metadata: {
          linkKind: SessionArtifactLinkKind.SessionPr,
          relationTypes: [SessionPrRelationType.Created],
          repositoryFullName: "closedloop-ai/closedloop-ai",
          prNumber: 8801,
          source: "DETERMINISTIC",
          confidence: 1.0,
          extractorVersion: 1,
        },
        target: {
          name: "marisolashgrove/detail-rollup",
          type: "BRANCH",
          branch: {
            repository: { fullName: "closedloop-ai/closedloop-ai" },
            currentPullRequestDetail: {
              number: 8801,
              title: "PR 8801",
              prState: PullRequestState.Open,
              closedAt: null,
              mergedAt: null,
              lastVerifiedAt: eventAt,
              isCurrent: true,
              repository: { fullName: "closedloop-ai/closedloop-ai" },
              additions: 6000,
              deletions: 2000,
            },
          },
        },
      };
      installDb({
        sessionDetail: {
          findFirst: vi.fn().mockResolvedValue(
            buildSessionDetailRecord({
              linesAdded: 130,
              linesRemoved: 6,
              inputTokens: 10,
              outputTokens: 5,
              artifact: {
                organizationId: "org-1",
                name: "Detail roll-up session",
                status: "completed",
                slug: "SES-8801",
                project: null,
                sourceLinks: [authoredPrLink],
              },
            })
          ),
        },
        sessionTranscript: { findMany: vi.fn().mockResolvedValue([]) },
        $queryRaw: queryRawWithTokenEventBuckets(
          tokenEventBucketRows("session-1", disagreeingStream(eventAt))
        ),
      });
    }

    it("counts the merged population only, and an all-open session divides into a measured 0", async () => {
      installOpenAuthoredPrDetailSession();

      const result = await agentSessionsService.findSessionDetail({
        id: "session-1",
        organizationId: "org-1",
      });
      expect(result?.estimatedCost).toBe(1.25);
      expect(result?.mergedAuthoredPrLinesChanged).toBe(0);
      expect(result?.authoredPrLinesChanged).toBe(8000);
      expect(result?.locPerDollar).toBe(0);
      expect(result?.locPerDollar).not.toBeCloseTo(6400, 10);
      expect(result?.locPerDollar).not.toBeCloseTo(108.8, 10);
      expect(result?.kloc).toBeNull();
    });
  });

  describe("detail LOC/$ is NOT AVAILABLE when the merged roll-up cannot be resolved (ISS-4448 / ISS-9980)", () => {
    it("emits null rather than collapsing an unresolvable roll-up onto a measured 0", async () => {
      const eventAt = new Date("2026-01-01T00:10:00.000Z");
      installDb({
        sessionDetail: {
          findFirst: vi.fn().mockResolvedValue(
            buildSessionDetailRecord({
              linesAdded: 51,
              linesRemoved: 5,
              branchLocSource: "branch_compare",
              branchLinesAdded: 3315,
              branchLinesRemoved: 689,
              branchFilesChanged: 42,
              inputTokens: 10,
              outputTokens: 5,
              artifact: {
                organizationId: "org-1",
                name: "Merged multi-PR session",
                status: "completed",
                slug: "SES-4448",
                project: null,
                sourceLinks: [],
              },
            })
          ),
        },
        sessionTranscript: { findMany: vi.fn().mockResolvedValue([]) },
        $queryRaw: queryRawWithTokenEventBuckets(
          tokenEventBucketRows("session-1", disagreeingStream(eventAt))
        ),
      });

      const result = await agentSessionsService.findSessionDetail({
        id: "session-1",
        organizationId: "org-1",
      });

      expect(result?.estimatedCost).toBe(1.25);
      expect(result?.branchDiffStats).toMatchObject({
        linesAdded: 3315,
        linesRemoved: 689,
      });
      expect(result?.mergedAuthoredPrLinesChanged).toBeNull();
      expect(result?.locPerDollar).toBeNull();
      expect(result?.kloc).toBeNull();
      expect(result?.locPerDollar).not.toBeCloseTo(3203.2, 10);
      expect(result?.locPerDollar).not.toBeCloseTo(44.8, 10);
    });
  });

  describe("event-stream row cap (ISS-5075)", () => {
    function buildEventRows(count: number) {
      return Array.from({ length: count }, (_unused, index) => ({
        externalEventId: `event-${index}`,
        agentExternalId: null,
        eventType: "tool_use",
        toolName: "Bash",
        eventCreatedAt: new Date(SESSION_STARTED_AT.getTime() + index),
      }));
    }

    it("serves the whole stream unflagged when the session is under the cap", async () => {
      installDb({
        sessionDetail: {
          findFirst: vi.fn().mockResolvedValue(
            buildSessionDetailRecord({
              events: buildEventRows(SESSION_DETAIL_EVENT_MAX_ROWS),
            })
          ),
        },
        sessionTranscript: { findMany: vi.fn().mockResolvedValue([]) },
      });

      const result = await agentSessionsService.findSessionDetail({
        id: "session-1",
        organizationId: "org-1",
      });

      expect(result?.events).toHaveLength(SESSION_DETAIL_EVENT_MAX_ROWS);
      expect(result?.eventsTruncated).toBeUndefined();
    });

    it("serves the bounded prefix and flags eventsTruncated when the read hits the cap", async () => {
      installDb({
        sessionDetail: {
          findFirst: vi.fn().mockResolvedValue(
            buildSessionDetailRecord({
              events: buildEventRows(SESSION_DETAIL_EVENT_MAX_ROWS + 1),
            })
          ),
        },
        sessionTranscript: { findMany: vi.fn().mockResolvedValue([]) },
      });

      const result = await agentSessionsService.findSessionDetail({
        id: "session-1",
        organizationId: "org-1",
      });

      expect(result?.events).toHaveLength(SESSION_DETAIL_EVENT_MAX_ROWS);
      expect(result?.events.at(-1)?.externalEventId).toBe(
        `event-${SESSION_DETAIL_EVENT_MAX_ROWS - 1}`
      );
      expect(result?.eventsTruncated).toBe(true);
    });

    it("suppresses per-turn costs when the turns stop at the event cap but the token stream runs on", async () => {
      const afterTheCap = new Date(
        SESSION_STARTED_AT.getTime() + SESSION_DETAIL_EVENT_MAX_ROWS + 60_000
      );
      installDb({
        sessionDetail: {
          findFirst: vi.fn().mockResolvedValue(
            buildSessionDetailRecord({
              events: buildEventRows(SESSION_DETAIL_EVENT_MAX_ROWS + 1),
            })
          ),
        },
        sessionTranscript: { findMany: vi.fn().mockResolvedValue([]) },
        $queryRaw: queryRawWithTokenEventBuckets(
          tokenEventBucketRows("session-1", [
            {
              eventCreatedAt: afterTheCap,
              estimatedCost: 7.5,
              inputTokens: 10,
              outputTokens: 5,
            },
          ])
        ),
      });

      const result = await agentSessionsService.findSessionDetail({
        id: "session-1",
        organizationId: "org-1",
      });

      expect(result?.eventsTruncated).toBe(true);
      const costBearing = result?.turnItems?.filter(
        (item) => (item as { costDelta?: number }).costDelta !== undefined
      );
      expect(costBearing).toEqual([]);
    });

    function buildRunningSubagent(externalAgentId: string) {
      return {
        externalAgentId,
        name: "explorer",
        type: "subagent",
        status: "running",
        startedAt: SESSION_STARTED_AT.toISOString(),
        updatedAt: new Date(
          SESSION_STARTED_AT.getTime() + 86_400_000
        ).toISOString(),
        endedAt: null,
      };
    }

    function findSubagentDuration(
      turnItems: TurnItem[] | undefined
    ): string | null | undefined {
      const subagent = (turnItems ?? []).find(
        (item): item is Extract<TurnItem, { type: "subagent" }> =>
          item.type === "subagent"
      );
      return subagent?.duration;
    }

    it("reports an unavailable duration for a running subagent whose events all fell past the cap", async () => {
      const runningSubagent = buildRunningSubagent("agent-past-the-cap");
      installDb({
        sessionDetail: {
          findFirst: vi.fn().mockResolvedValue(
            buildSessionDetailRecord({
              events: buildEventRows(SESSION_DETAIL_EVENT_MAX_ROWS + 1),
              agents: [runningSubagent],
            })
          ),
        },
        sessionTranscript: { findMany: vi.fn().mockResolvedValue([]) },
      });

      const result = await agentSessionsService.findSessionDetail({
        id: "session-1",
        organizationId: "org-1",
      });

      expect(result?.eventsTruncated).toBe(true);
      expect(findSubagentDuration(result?.turnItems)).toBeNull();
      expect(result?.agents[0]?.updatedAt).toBe(runningSubagent.updatedAt);
      expect(result?.agents[0]?.startedAt).toBe(runningSubagent.startedAt);
    });

    it("reports an unavailable duration for a running subagent with events on both sides of the cap", async () => {
      const runningSubagent = buildRunningSubagent("agent-across-the-cap");
      const rows = buildEventRows(SESSION_DETAIL_EVENT_MAX_ROWS + 1).map(
        (row, index) =>
          index === 0
            ? { ...row, agentExternalId: runningSubagent.externalAgentId }
            : row
      );
      installDb({
        sessionDetail: {
          findFirst: vi.fn().mockResolvedValue(
            buildSessionDetailRecord({
              events: rows,
              agents: [runningSubagent],
            })
          ),
        },
        sessionTranscript: { findMany: vi.fn().mockResolvedValue([]) },
      });

      const result = await agentSessionsService.findSessionDetail({
        id: "session-1",
        organizationId: "org-1",
      });

      expect(result?.eventsTruncated).toBe(true);
      expect(
        result?.events.some(
          (event) => event.agentExternalId === runningSubagent.externalAgentId
        )
      ).toBe(true);
      expect(findSubagentDuration(result?.turnItems)).toBeNull();
    });

    it("keeps a running subagent's duration when the stream is whole", async () => {
      const eventLessAgent = {
        ...buildRunningSubagent("agent-quiet"),
        updatedAt: new Date(
          SESSION_STARTED_AT.getTime() + 60_000
        ).toISOString(),
      };
      installDb({
        sessionDetail: {
          findFirst: vi.fn().mockResolvedValue(
            buildSessionDetailRecord({
              events: buildEventRows(3),
              agents: [eventLessAgent],
            })
          ),
        },
        sessionTranscript: { findMany: vi.fn().mockResolvedValue([]) },
      });

      const result = await agentSessionsService.findSessionDetail({
        id: "session-1",
        organizationId: "org-1",
      });

      expect(result?.eventsTruncated).toBeUndefined();
      expect(result?.agents[0]?.updatedAt).toBe(eventLessAgent.updatedAt);
      expect(findSubagentDuration(result?.turnItems)).not.toBeNull();
    });
  });
});

describe("agentSessionsService — subagent transcripts are never bounded (ISS-5762)", () => {
  const SIDECHAIN_COUNT = 122;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  function seedTranscripts() {
    const rows = [
      {
        fileKey: "main",
        uploadStatus: TranscriptUploadStatus.Uploaded,
        computeTargetId: "target-1",
        externalSessionId: "external-session-1",
        uploadedAt: SESSION_UPDATED_AT,
        lastObservedAt: SESSION_UPDATED_AT,
      },
      ...Array.from({ length: SIDECHAIN_COUNT }, (_unused, index) => ({
        fileKey: `subagent:agent-${index + 1}`,
        uploadStatus: TranscriptUploadStatus.Uploaded,
        computeTargetId: "target-1",
        externalSessionId: "external-session-1",
        uploadedAt: SESSION_UPDATED_AT,
        lastObservedAt: SESSION_UPDATED_AT,
      })),
    ];
    const findMany = vi.fn().mockResolvedValue(rows);
    installDb({
      sessionDetail: {
        findFirst: vi.fn().mockResolvedValue(buildSessionDetailRecord()),
      },
      sessionTranscript: { findMany },
    });
    return findMany;
  }

  it("serves every sidechain summary a session owns", async () => {
    seedTranscripts();

    const result = await agentSessionsService.findSessionDetail({
      id: "session-1",
      organizationId: "org-1",
    });

    expect(result?.transcripts).toHaveLength(SIDECHAIN_COUNT + 1);
    expect(
      result?.transcripts?.filter((file) =>
        file.fileKey.startsWith("subagent:")
      )
    ).toHaveLength(SIDECHAIN_COUNT);
    expect(
      result?.transcripts?.some(
        (file) => file.fileKey === `subagent:agent-${SIDECHAIN_COUNT}`
      )
    ).toBe(true);
  });

  it("issues the transcript read with no row bound at all", async () => {
    const findMany = seedTranscripts();

    await agentSessionsService.findSessionDetail({
      id: "session-1",
      organizationId: "org-1",
    });

    const args = findMany.mock.calls[0]?.[0];
    expect(args).toBeDefined();
    expect(args).not.toHaveProperty("take");
    expect(args).not.toHaveProperty("skip");
    expect(args).not.toHaveProperty("cursor");
  });
});

/** A complete per-event stream ($0.15 + $0.35, 10 + 5 tokens) that disagrees with the $1.25 rollup. */
function disagreeingStream(eventAt: Date) {
  return [
    {
      eventCreatedAt: eventAt,
      estimatedCost: 0.15,
      inputTokens: 6,
      outputTokens: 3,
    },
    {
      eventCreatedAt: eventAt,
      estimatedCost: 0.35,
      inputTokens: 4,
      outputTokens: 2,
    },
  ];
}
