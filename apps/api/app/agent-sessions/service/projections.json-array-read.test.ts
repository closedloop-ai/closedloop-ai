import { SessionTraceThrottleSourceType } from "@repo/api/src/types/agent-session";
import { ArtifactType } from "@repo/api/src/types/artifact";
import { BranchParticipationKind } from "@repo/api/src/types/branch";
import { SessionArtifactLinkKind } from "@repo/api/src/types/session-artifact-link";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildSessionDetailRecord,
  installDb,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import { agentSessionsService } from "../service";
import { JsonArrayIncompleteReason } from "./coercion";
import {
  resetUnreadableTraceSourceEmissionBudget,
  UNREADABLE_SESSION_TRACE_SOURCES_EVENT,
} from "./session-trace-source-reads";
import {
  corruptAgentRosterOrgBudget,
  corruptAgentRosterThrottle,
} from "./synced-agent-roster-telemetry";

const mockWarn = vi.fn();

function sessionBranchSourceLink(branchName: string) {
  return {
    branchParticipation: BranchParticipationKind.Wrote,
    metadata: {
      linkKind: SessionArtifactLinkKind.SessionBranch,
      repositoryFullName: "closedloop-ai/closedloop-ai",
      source: "DETERMINISTIC",
      confidence: 1.0,
      extractorVersion: 1,
    },
    target: {
      id: `branch-${branchName}`,
      name: branchName,
      type: ArtifactType.Branch,
      branch: {
        repository: { fullName: "closedloop-ai/closedloop-ai" },
      },
    },
  };
}

vi.mock("@repo/observability/log", () => ({
  log: {
    error: vi.fn(),
    info: vi.fn(),
    warn: (...args: unknown[]) => mockWarn(...args),
  },
}));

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

describe("agentSessionsService persisted JSON array reads", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    corruptAgentRosterThrottle.clear();
    corruptAgentRosterOrgBudget.clear();
    resetUnreadableTraceSourceEmissionBudget();
  });
  it("keeps the readable members of a partially corrupt persisted array (ISS-6978)", async () => {
    installDb({
      sessionDetail: {
        findFirst: vi.fn().mockResolvedValue(
          buildSessionDetailRecord({
            pullRequests: [
              { num: 41, title: "First PR", status: "merged" },
              { num: 42, title: "" },
              { num: 43, title: "Third PR", status: "open" },
            ],
            artifact: {
              organizationId: "org-1",
              name: "Session One",
              status: "completed",
              slug: "SES-1",
              project: {
                id: "project-1",
                name: "Agent Platform",
                slug: "agent-platform",
              },
              sourceLinks: [sessionBranchSourceLink("feat/iss-6978")],
            },
            phaseLoopbacks: [
              { from: "ship" },
              { from: "ship", to: "build", label: "reopen", depth: 1 },
            ],
          })
        ),
      },
    });

    const result = await agentSessionsService.findSessionDetail({
      id: "session-1",
      organizationId: "org-1",
    });

    expect(result?.prs?.map((pr) => pr.num)).toEqual([41, 43]);
    expect(result?.phaseLoopbacks).toEqual([
      { from: "ship", to: "build", label: "reopen", depth: 1 },
    ]);
  });
  it("still collapses the four fallback-tier arrays whole (ISS-6978 exception)", async () => {
    installDb({
      sessionDetail: {
        findFirst: vi.fn().mockResolvedValue(
          buildSessionDetailRecord({
            phases: [
              {
                key: "plan",
                label: "Plan",
                dur: "2m",
                cost: "$0.10",
                cOut: 1,
                cCache: 0,
                cIn: 2,
              },
              { key: "ship", label: "Ship" },
            ],
            activityBuckets: [
              {
                label: "plan",
                cIn: 1,
                cOut: 1,
                cCache: 0,
                total: 2,
                toolStart: 0,
                tl0: 0,
                byModel: {},
              },
              { label: "bad bucket" },
            ],
            markers: [
              { kind: "commit", x: 10, t: "17:00", label: "commit", tl: 0 },
              { kind: "commit", x: 200 },
            ],
            throttles: [
              { x0: 10, t0: "17:00", t1: "17:05", durMin: 5, tl: 0 },
              { x0: 500 },
            ],
          })
        ),
      },
    });

    const result = await agentSessionsService.findSessionDetail({
      id: "session-1",
      organizationId: "org-1",
    });

    expect(result).toMatchObject({
      activityBuckets: [],
      markers: [],
      throttles: [],
      phases: [],
    });
  });
  it("serves the readable trace sources of a corrupt column and raises the monitored event once", async () => {
    installDb({
      sessionDetail: {
        findFirst: vi.fn().mockResolvedValue(
          buildSessionDetailRecord({
            artifactId: SESSION_ID,
            throttleSources: [
              READABLE_THROTTLE_SOURCE,
              { sourceType: SessionTraceThrottleSourceType.ApiError },
              { provider: "anthropic" },
              SECOND_READABLE_THROTTLE_SOURCE,
            ],
            correctionSources: "not-json",
          })
        ),
      },
    });

    const result = await agentSessionsService.findSessionDetail({
      id: SESSION_ID,
      organizationId: "org-1",
    });

    expect(result?.throttleSources?.map((source) => source.provider)).toEqual([
      "anthropic",
      "openai",
    ]);
    expect(
      mockWarn.mock.calls.filter(
        ([event]) => event === UNREADABLE_SESSION_TRACE_SOURCES_EVENT
      )
    ).toHaveLength(1);
    expect(mockWarn).toHaveBeenCalledWith(
      UNREADABLE_SESSION_TRACE_SOURCES_EVENT,
      {
        organizationId: "org-1",
        sessionId: SESSION_ID,
        fields: [
          {
            field: "throttleSources",
            reason: JsonArrayIncompleteReason.UnreadableMembers,
            unreadableMembers: 2,
          },
          {
            field: "correctionSources",
            reason: JsonArrayIncompleteReason.UnreadableValue,
          },
        ],
      }
    );
  });
  it("stays off the monitored channel for a session whose trace columns are whole", async () => {
    installDb({
      sessionDetail: {
        findFirst: vi.fn().mockResolvedValue(
          buildSessionDetailRecord({
            throttleSources: [READABLE_THROTTLE_SOURCE],
          })
        ),
      },
    });

    await agentSessionsService.findSessionDetail({
      id: "session-1",
      organizationId: "org-1",
    });

    expect(
      mockWarn.mock.calls.filter(
        ([event]) => event === UNREADABLE_SESSION_TRACE_SOURCES_EVENT
      )
    ).toHaveLength(0);
  });
});

const SESSION_ID = "0196f2df-5b7d-7e72-9e4c-8d8af9fba001";
const READABLE_THROTTLE_SOURCE = {
  sourceType: SessionTraceThrottleSourceType.ProviderRateLimit,
  provider: "anthropic",
  observedAt: "2026-05-20T17:02:00.000Z",
};
const SECOND_READABLE_THROTTLE_SOURCE = {
  sourceType: SessionTraceThrottleSourceType.UsageLimit,
  provider: "openai",
  observedAt: "2026-05-20T17:04:00.000Z",
};
