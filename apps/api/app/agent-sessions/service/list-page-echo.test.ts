import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildAgentSessionDbMock,
  buildSessionListRecord,
  DEFAULT_LIST_PAGE_ECHO,
  installDb,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import { readSessionListOffsetPageMock } from "@/__tests__/support/agent-sessions/service.test-mocks";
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

const ORG_ID = "019f0fcb-8336-7c4d-9f64-528fb9520c32";

describe("agentSessionsService.findSessions page echo (ISS-9555)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  function installPage(input: { rows: unknown[]; total: number }) {
    const sessionDetail = buildAgentSessionDbMock({
      findMany: vi.fn().mockResolvedValue(input.rows),
      count: vi.fn().mockResolvedValue(input.total),
    });
    installDb({ sessionDetail });
    return sessionDetail;
  }

  async function findSessionsAt(input: { offset: number; limit: number }) {
    return await agentSessionsService.findSessions({
      organizationId: ORG_ID,
      filters: { limit: input.limit, offset: input.offset } as never,
    } as never);
  }

  it("echoes the honoured limit and the offset the rows came from", async () => {
    installPage({ rows: [buildSessionListRecord()], total: 55 });

    const response = await findSessionsAt({ offset: 20, limit: 10 });

    expect(response.pageInfo).toEqual({
      ...DEFAULT_LIST_PAGE_ECHO,
      limit: 10,
      offset: 20,
    });
  });

  it("answers an out-of-range offset empty AT that offset, in one read", async () => {
    installPage({ rows: [], total: 25 });

    const response = await findSessionsAt({ offset: 120, limit: 10 });

    expect(response.items).toEqual([]);
    expect(response.total).toBe(25);
    expect(response.pageInfo?.offset).toBe(120);
    expect(readSessionListOffsetPageMock).toHaveBeenCalledTimes(1);
    expect(readSessionListOffsetPageMock.mock.calls[0]?.[1]).toEqual({
      offset: 120,
      limit: 10,
    });
  });
});
