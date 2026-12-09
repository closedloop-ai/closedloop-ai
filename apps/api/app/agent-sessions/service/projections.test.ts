import { DocumentType, PullRequestState } from "@repo/api/src/types/document";
import { SessionPrRelationType } from "@repo/api/src/types/session-artifact-link";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildPersistedAgent,
  buildSessionDetailRecord,
  buildSessionListRecord,
  installDb,
  SESSION_STARTED_AT,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import {
  queryRawWithTokenEventBuckets,
  tokenEventBucketRows,
} from "@/__tests__/support/agent-sessions/token-event-buckets.test-fixtures";
import { agentSessionsService } from "../service";

vi.mock("@repo/database", async () => {
  const { databaseModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return databaseModuleMock();
});

vi.mock("./session-list-compiled-read", async () => {
  const { compiledSessionListReadModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return compiledSessionListReadModuleMock();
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

  it("serves the raw active status for an awaiting-input row (no Waiting projection)", async () => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          buildSessionListRecord({
            awaitingInputSince: new Date("2026-05-20T17:03:00.000Z"),
            sessionEndedAt: null,
            artifact: {
              name: "Awaiting Session",
              status: SESSION_STATUS.ACTIVE,
              slug: "SES-WAIT",
              project: null,
            },
          }),
        ]),
        count: vi.fn().mockResolvedValue(1),
      },
    });

    const result = await agentSessionsService.findSessions({
      organizationId: "org-1",
      filters: {},
    });
    expect(result.items[0]?.status).toBe(SESSION_STATUS.ACTIVE);
  });
  it("serves the raw status for an awaiting-input row that has ended (no Waiting projection)", async () => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          buildSessionListRecord({
            awaitingInputSince: new Date("2026-05-20T17:03:00.000Z"),
            sessionEndedAt: new Date("2026-05-20T17:10:00.000Z"),
            artifact: {
              name: "Ended Awaiting Session",
              status: SESSION_STATUS.INACTIVE,
              slug: "SES-ENDED-WAIT",
              project: null,
            },
          }),
        ]),
        count: vi.fn().mockResolvedValue(1),
      },
    });

    const result = await agentSessionsService.findSessions({
      organizationId: "org-1",
      filters: {},
    });

    expect(result.items[0]?.status).toBe(SESSION_STATUS.INACTIVE);
  });
  it("keeps an errored session as Error (not Blocked), even with a merged PR", async () => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          buildSessionListRecord({
            state: null,
            artifact: {
              name: "Errored but shipped",
              status: SESSION_STATUS.ERROR,
              slug: "SES-ERR",
              project: null,
              sourceLinks: [
                {
                  metadata: {
                    linkKind: "session_pr",
                    relationTypes: [SessionPrRelationType.Created],
                    repositoryFullName: "closedloop-ai/closedloop-ai",
                    prNumber: 4287,
                    source: "DETERMINISTIC",
                    confidence: 1.0,
                    extractorVersion: 1,
                  },
                  target: {
                    name: "errored-session/head-ref",
                    branch: {
                      repository: {
                        fullName: "closedloop-ai/closedloop-ai",
                      },
                      currentPullRequestDetail: {
                        number: 4287,
                        title: "Shipped PR",
                        prState: PullRequestState.Merged,
                        closedAt: null,
                        mergedAt: new Date("2026-07-20T02:10:11.000Z"),
                        lastVerifiedAt: new Date("2026-07-20T02:09:00.000Z"),
                        isCurrent: true,
                        repository: {
                          fullName: "closedloop-ai/closedloop-ai",
                        },
                      },
                    },
                  },
                },
              ],
            },
          }),
        ]),
        count: vi.fn().mockResolvedValue(1),
      },
    });

    const result = await agentSessionsService.findSessions({
      organizationId: "org-1",
      filters: {},
    });

    expect(result.items[0]?.status).toBe(SESSION_STATUS.ERROR);
    expect(result.items[0]?.prsMerged).toBe(1);
  });
  it("projects a session→FEAT link into linkedArtifacts", async () => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          buildSessionListRecord({
            artifact: {
              name: "Planning session",
              status: SESSION_STATUS.INACTIVE,
              slug: "SES-FEAT",
              project: null,
              sourceLinks: [
                {
                  metadata: {
                    role: "input",
                    method: "mcp_tool_call",
                    isPrimary: false,
                  },
                  target: {
                    id: "feat-artifact-1",
                    name: "Pack-scanner worker",
                    slug: "FEA-3628",
                    type: "DOCUMENT",
                    subtype: DocumentType.Feature,
                    branch: null,
                  },
                },
              ],
            },
          }),
        ]),
        count: vi.fn().mockResolvedValue(1),
      },
    });

    const result = await agentSessionsService.findSessions({
      organizationId: "org-1",
      filters: {},
    });

    expect(result.items[0]?.linkedArtifacts).toEqual([
      {
        id: "feat-artifact-1",
        slug: "FEA-3628",
        name: "Pack-scanner worker",
        documentType: DocumentType.Feature,
        role: "input",
      },
    ]);
    expect(result.items[0]?.prs).toEqual([]);
  });
  it("derives documentType for a session→DOC link", async () => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          buildSessionListRecord({
            artifact: {
              name: "Doc session",
              status: SESSION_STATUS.INACTIVE,
              slug: "SES-DOC",
              project: null,
              sourceLinks: [
                {
                  metadata: {
                    role: "input",
                    method: "mcp_tool_call",
                    isPrimary: false,
                  },
                  target: {
                    id: "doc-artifact-1",
                    name: "Runbook",
                    slug: "DOC-1",
                    type: "DOCUMENT",
                    subtype: DocumentType.Doc,
                    branch: null,
                  },
                },
              ],
            },
          }),
        ]),
        count: vi.fn().mockResolvedValue(1),
      },
    });

    const result = await agentSessionsService.findSessions({
      organizationId: "org-1",
      filters: {},
    });

    expect(result.items[0]?.linkedArtifacts).toEqual([
      {
        id: "doc-artifact-1",
        slug: "DOC-1",
        name: "Runbook",
        documentType: DocumentType.Doc,
        role: "input",
      },
    ]);
  });
  it("returns an empty linkedArtifacts list when no artifact links exist", async () => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          buildSessionListRecord({
            artifact: {
              name: "No-links session",
              status: SESSION_STATUS.INACTIVE,
              slug: "SES-NOLINK",
              project: null,
              sourceLinks: [],
            },
          }),
        ]),
        count: vi.fn().mockResolvedValue(1),
      },
    });

    const result = await agentSessionsService.findSessions({
      organizationId: "org-1",
      filters: {},
    });

    expect(result.items[0]?.linkedArtifacts).toEqual([]);
  });
  it("passes billingMode through for subscription sessions", async () => {
    installDb({
      sessionDetail: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            buildSessionListRecord({ billingMode: "max_5x" }),
          ]),
        count: vi.fn().mockResolvedValue(1),
      },
    });

    const result = await agentSessionsService.findSessions({
      organizationId: "org-1",
      filters: {},
    });

    expect(result.items[0]?.billingMode).toBe("max_5x");
  });
  it("projects null billingMode when the record has no billing mode", async () => {
    installDb({
      sessionDetail: {
        findMany: vi
          .fn()
          .mockResolvedValue([buildSessionListRecord({ billingMode: null })]),
        count: vi.fn().mockResolvedValue(1),
      },
    });

    const result = await agentSessionsService.findSessions({
      organizationId: "org-1",
      filters: {},
    });

    expect(result.items[0]?.billingMode).toBeNull();
  });
  it("projects detail events with deterministic ordering and useful tool details", async () => {
    const findFirst = vi.fn().mockResolvedValue(
      buildSessionDetailRecord({
        artifact: {
          organizationId: "org-1",
          name: "Session One",
          status: SESSION_STATUS.ACTIVE,
          slug: "SES-1",
          project: null,
        },
        events: [
          {
            id: "00000000-0000-0000-0000-000000000001",
            externalEventId: "event-b",
            agentExternalId: "agent-1",
            eventType: "human_prompt",
            toolName: null,
            summary: null,
            data: { prompt: "secret prompt", filePath: "prompts/task.md" },
            eventCreatedAt: SESSION_STARTED_AT,
          },
          {
            id: "00000000-0000-0000-0000-000000000002",
            externalEventId: "event-c",
            agentExternalId: "agent-1",
            eventType: "tool_use",
            toolName: "Read",
            summary: "secret summary",
            data: {
              filePath: "src/safe.ts",
              output: "secret output",
              tool_response: {
                stdout: "secret stdout",
                status: "success",
              },
            },
            eventCreatedAt: SESSION_STARTED_AT,
          },
        ],
      })
    );

    installDb({
      sessionDetail: { findFirst },
    });

    const result = await agentSessionsService.findSessionDetail({
      id: "session-1",
      organizationId: "org-1",
    });

    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          events: expect.objectContaining({
            orderBy: [
              { eventCreatedAt: "asc" },
              { externalEventId: "asc" },
              { id: "asc" },
            ],
          }),
        }),
      })
    );
    expect(result?.events).toEqual([
      expect.objectContaining({
        externalEventId: "event-b",
        eventType: "human_prompt",
        toolName: null,
      }),
      expect.objectContaining({
        externalEventId: "event-c",
        eventType: "tool_use",
        toolName: "Read",
      }),
    ]);
    for (const event of result?.events ?? []) {
      expect(Object.hasOwn(event, "summary")).toBe(false);
      expect(Object.hasOwn(event, "data")).toBe(false);
    }
    const serialized = JSON.stringify(result);
    for (const secret of [
      "secret prompt",
      "secret summary",
      "secret output",
      "secret stdout",
    ]) {
      expect(serialized).not.toContain(secret);
    }
    expect(result).not.toHaveProperty("timeline");
    const readTool = result?.turnItems
      ?.flatMap((item) => (item.type === "tools" ? item.items : []))
      .find((item) => item.label === "Read");
    expect(readTool).toBeDefined();
    expect(readTool?.detail).toBe("");
  });
  it("derives the per-phase activitySegments from the raw tiling + token events (FEA-2275)", async () => {
    const planStart = new Date("2026-05-20T00:00:00.000Z");
    const implementStart = new Date("2026-05-20T01:00:00.000Z");
    const sessionEnd = new Date("2026-05-20T02:00:00.000Z");
    const findFirst = vi.fn().mockResolvedValue(
      buildSessionDetailRecord({
        artifact: {
          organizationId: "org-1",
          name: "Session One",
          status: SESSION_STATUS.INACTIVE,
          slug: "SES-1",
          project: null,
        },
        activitySegmentRows: [
          {
            phase: "plan",
            startMs: planStart.getTime(),
            endMs: implementStart.getTime(),
            confidence: 0.9,
            evidenceLayers: ["declared"],
            classifierVersion: 1,
            workItemRef: null,
            subagentId: null,
          },
          {
            phase: "implement",
            startMs: implementStart.getTime(),
            endMs: sessionEnd.getTime(),
            confidence: 0.6,
            evidenceLayers: ["structural"],
            classifierVersion: 1,
            workItemRef: null,
            subagentId: null,
          },
        ],
      })
    );
    // One priced event per phase span.
    const queryRaw = queryRawWithTokenEventBuckets(
      tokenEventBucketRows("session-1", [
        {
          eventCreatedAt: new Date("2026-05-20T00:30:00.000Z"),
          estimatedCost: 0.1,
          inputTokens: 100,
          outputTokens: 10,
          cacheReadTokens: 5,
          cacheWriteTokens: 0,
        },
        {
          eventCreatedAt: new Date("2026-05-20T01:30:00.000Z"),
          estimatedCost: 0.2,
          inputTokens: 400,
          outputTokens: 40,
          cacheReadTokens: 0,
          cacheWriteTokens: 20,
        },
      ])
    );

    installDb({ sessionDetail: { findFirst }, $queryRaw: queryRaw });

    const result = await agentSessionsService.findSessionDetail({
      id: "session-1",
      organizationId: "org-1",
    });

    // The loaded phase-span bounds join the breakpoints, so the sums bin into
    // phases exactly.
    expect(queryRaw).toHaveBeenCalledWith(
      expect.objectContaining({
        values: expect.arrayContaining([
          expect.arrayContaining(
            [planStart, implementStart, sessionEnd].map((at) =>
              BigInt(at.getTime())
            )
          ),
        ]),
      })
    );

    const segments = result?.activitySegments ?? [];
    expect(segments.map((s) => s.key)).toEqual(["plan", "implement"]);
    const plan = segments.find((s) => s.key === "plan");
    const implement = segments.find((s) => s.key === "implement");
    expect(plan).toMatchObject({
      costUsd: 0.1,
      inputTokens: 100,
      source: "explicit",
    });
    expect(implement).toMatchObject({
      costUsd: 0.2,
      inputTokens: 400,
      source: "loop_perf",
    });
    const segmentCost = segments.reduce((sum, s) => sum + s.costUsd, 0);
    expect(segmentCost).toBeLessThanOrEqual(result?.estimatedCost ?? 0);
    expect(segmentCost).toBeCloseTo(0.3, 10);
  });
  it("never surfaces turn text on the cloud read, even from a legacy row that still carries it", async () => {
    const rawContentData = {
      filePath: "src/safe.ts",
      content: "file contents",
      new_string: "after edit",
      old_string: "before edit",
      output: "secret output",
      patch: "@@ diff @@",
      prompt: "secret prompt",
      reasoning: "chain of thought",
      stderr: "secret stderr",
      stdout: "secret stdout",
      text: "completion text",
    };
    const findFirst = vi.fn().mockResolvedValue(
      buildSessionDetailRecord({
        artifact: {
          organizationId: "org-1",
          name: "Session One",
          status: SESSION_STATUS.ACTIVE,
          slug: "SES-1",
          project: null,
        },
        events: [
          {
            id: "00000000-0000-0000-0000-000000000001",
            externalEventId: "event-raw",
            agentExternalId: "agent-1",
            eventType: "tool_use",
            toolName: "Edit",
            summary: "legacy summary text",
            data: rawContentData,
            eventCreatedAt: SESSION_STARTED_AT,
          },
        ],
      })
    );

    installDb({
      sessionDetail: { findFirst },
    });

    const result = await agentSessionsService.findSessionDetail({
      id: "session-1",
      organizationId: "org-1",
    });

    expect(result?.events?.[0]).toEqual(
      expect.objectContaining({
        externalEventId: "event-raw",
        eventType: "tool_use",
        toolName: "Edit",
      })
    );
    expect(Object.hasOwn(result?.events?.[0] ?? {}, "summary")).toBe(false);
    expect(Object.hasOwn(result?.events?.[0] ?? {}, "data")).toBe(false);
    const serialized = JSON.stringify(result);
    for (const secret of [
      "legacy summary text",
      "file contents",
      "after edit",
      "before edit",
      "secret output",
      "@@ diff @@",
      "secret prompt",
      "chain of thought",
      "secret stderr",
      "secret stdout",
      "completion text",
    ]) {
      expect(serialized).not.toContain(secret);
    }
  });
  it("projects detail metadata messages into turn rows without serving the timeline (ISS-12277)", async () => {
    installDb({
      sessionDetail: {
        findFirst: vi.fn().mockResolvedValue(
          buildSessionDetailRecord({
            metadata: {
              kind: "fixture",
              messages: [
                {
                  role: "human",
                  timestamp: "2026-05-20T17:00:00.000Z",
                  text: "Please inspect the failing test.",
                },
                {
                  role: "assistant",
                  timestamp: "2026-05-20T17:01:00.000Z",
                  text: "I found the failing assertion.",
                  model: "gpt-5.5",
                },
                {
                  role: "human",
                  timestamp: "2026-05-20T17:02:00.000Z",
                },
              ],
            },
          })
        ),
      },
    });

    const result = await agentSessionsService.findSessionDetail({
      id: "session-1",
      organizationId: "org-1",
    });

    expect(result).not.toHaveProperty("timeline");
    const say = result?.turnItems?.find((item) => item.type === "say");
    expect(say).toMatchObject({ type: "say", model: "gpt-5.5" });
    expect(
      result?.turnItems
        ?.slice(0, 3)
        .map((item) => [item.type, "text" in item ? item.text : null])
    ).toEqual([
      ["prompt", "Please inspect the failing test."],
      ["say", "I found the failing assertion."],
      ["prompt", ""],
    ]);
  });
  it("projects subagent agents into redaction-safe turn items", async () => {
    installDb({
      sessionDetail: {
        findFirst: vi.fn().mockResolvedValue(
          buildSessionDetailRecord({
            model: "gpt-5.5",
            agents: [
              buildPersistedAgent({
                externalAgentId: "agent-main",
                name: "Main worker",
                type: "main",
              }),
              buildPersistedAgent({
                externalAgentId: "agent-review",
                name: "Review lane",
                type: "subagent",
                subagentType: "review",
                status: "failed",
                startedAt: "2026-05-20T17:01:00.000Z",
                updatedAt: "2026-05-20T17:03:00.000Z",
                endedAt: "2026-05-20T17:03:00.000Z",
                parentExternalAgentId: "agent-main",
              }),
            ],
            events: [
              {
                id: "00000000-0000-0000-0000-000000000010",
                externalEventId: "event-subagent",
                agentExternalId: "agent-review",
                eventType: "tool_error",
                toolName: "vitest",
                summary: "raw subagent summary must not leak",
                data: { output: "secret subagent output" },
                eventCreatedAt: new Date("2026-05-20T17:02:00.000Z"),
              },
            ],
          })
        ),
      },
    });

    const result = await agentSessionsService.findSessionDetail({
      id: "session-1",
      organizationId: "org-1",
    });

    const subagentTurn = result?.turnItems?.find(
      (item) => item.type === "subagent"
    );
    expect(subagentTurn).toMatchObject({
      type: "subagent",
      sub: "Review lane",
      subagentType: "review",
      status: "failed",
      model: "gpt-5.5",
      duration: "2m",
      body: expect.arrayContaining([
        {
          kind: "tool",
          text: "vitest",
          t: "2026-05-20T17:02:00.000Z",
          err: true,
        },
        {
          kind: "status",
          text: "failed",
          t: "2026-05-20T17:03:00.000Z",
          err: true,
        },
      ]),
    });
    expect(JSON.stringify(subagentTurn)).not.toContain(
      "secret subagent output"
    );
    expect(JSON.stringify(subagentTurn)).not.toContain("raw subagent summary");
  });
  it("falls back safely for malformed persisted trace JSON", async () => {
    installDb({
      sessionDetail: {
        findFirst: vi.fn().mockResolvedValue(
          buildSessionDetailRecord({
            pullRequests: [{ num: 1 }],
            activityBuckets: [{ label: "bad bucket" }],
            sessionSpan: { first: "00:00:00" },
            markers: [{ kind: "commit", x: 200 }],
            throttles: "not-json",
            phases: [{ key: "build" }],
            phaseIterations: { build: -1 },
            phaseLoopbacks: [{ from: "ship" }],
          })
        ),
      },
    });

    const result = await agentSessionsService.findSessionDetail({
      id: "session-1",
      organizationId: "org-1",
    });

    expect(result).toMatchObject({
      prs: [],
      activityBuckets: [],
      span: null,
      markers: [],
      throttles: [],
      phases: [],
      phaseIterations: {},
      phaseLoopbacks: [],
    });
  });
});
