import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildAgentSessionDbMock,
  buildSessionDetailRecord,
  buildSessionListRecord,
  DEFAULT_LIST_PAGE_ECHO,
  installDb,
  SESSION_STARTED_AT,
} from "@/__tests__/support/agent-sessions/service.test-harness";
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

describe("organization-scoped Sessions reads", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  it("serves an organization page with the assignee as the wire user", async () => {
    const findMany = vi.fn().mockResolvedValue([
      buildSessionListRecord({
        artifactId: "session-2",
        artifact: {
          ...(buildSessionListRecord().artifact as Record<string, unknown>),
          assignee: {
            id: "user-2",
            email: "grace@example.com",
            firstName: "Grace",
            lastName: "Hopper",
            avatarUrl: null,
          },
        },
      }),
    ]);
    const count = vi.fn().mockResolvedValue(1);

    installDb({
      sessionDetail: buildAgentSessionDbMock({
        findMany,
        count,
      }),
    });

    await expect(
      agentSessionsService.findSessions({
        organizationId: "org-1",
        filters: { quality: "all" },
      })
    ).resolves.toEqual({
      items: [
        expect.objectContaining({
          id: "session-2",
          user: expect.objectContaining({
            id: "user-2",
          }),
        }),
      ],
      total: 1,
      idleCount: 0,
      viewerScope: AgentSessionViewerScope.Organization,
      pageInfo: DEFAULT_LIST_PAGE_ECHO,
    });
  });
  it("loads full same-organization session details without requiring ownership", async () => {
    const findMany = vi.fn().mockResolvedValue([
      buildSessionDetailRecord({
        artifactId: "session-2",
        artifact: {
          ...(buildSessionListRecord().artifact as Record<string, unknown>),
          assignee: {
            id: "user-2",
            email: "grace@example.com",
            firstName: "Grace",
            lastName: "Hopper",
            avatarUrl: null,
          },
        },
        events: [
          {
            id: "00000000-0000-0000-0000-000000000001",
            externalEventId: "event-1",
            agentExternalId: "agent-1",
            eventType: "message",
            toolName: null,
            summary: "Assistant replied",
            data: { text: "Full text history" },
            eventCreatedAt: SESSION_STARTED_AT,
          },
        ],
      }),
    ]);

    installDb({
      sessionDetail: buildAgentSessionDbMock({
        findMany,
      }),
    });

    await expect(
      agentSessionsService.findSessionDetail({
        id: "session-2",
        organizationId: "org-1",
      })
    ).resolves.toEqual(
      expect.objectContaining({
        id: "session-2",
        user: expect.objectContaining({
          id: "user-2",
        }),
        events: [
          expect.objectContaining({
            externalEventId: "event-1",
            eventType: "message",
          }),
        ],
      })
    );

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          artifactId: { in: ["session-2"] },
          artifact: { is: { organizationId: "org-1" } },
        },
      })
    );
  });
});
