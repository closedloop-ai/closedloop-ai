import { SESSION_DETAIL_EVENT_MAX_ROWS } from "@repo/api/src/types/agent-session-detail-limits";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildSessionDetailRecord,
  installDb,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import { agentSessionsService } from "../service";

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

beforeEach(() => {
  vi.clearAllMocks();
});

describe("session detail events read shape (ISS-5075)", () => {
  it("selects the served columns, orders deterministically, and reads one past the cap", async () => {
    const findFirst = vi.fn().mockResolvedValue(buildSessionDetailRecord());
    installDb({
      sessionDetail: { findFirst },
      sessionTranscript: { findMany: vi.fn().mockResolvedValue([]) },
    });

    await agentSessionsService.findSessionDetail({
      id: "session-1",
      organizationId: "org-1",
    });

    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({
          events: {
            select: {
              externalEventId: true,
              agentExternalId: true,
              eventType: true,
              toolName: true,
              eventCreatedAt: true,
            },
            orderBy: [
              { eventCreatedAt: "asc" },
              { externalEventId: "asc" },
              { id: "asc" },
            ],
            take: SESSION_DETAIL_EVENT_MAX_ROWS + 1,
          },
        }),
      })
    );
  });
});
