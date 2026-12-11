import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
} from "@repo/api/src/types/agent-session";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildDefaultAgentSessionEventMocks,
  buildDefaultAgentSessionMocks,
  buildSlugCounterMock,
  buildSyncedSession,
  installDb,
  PERSISTED_SESSION_ARTIFACT_ID,
  persistedSessionDetail,
  SESSION_STARTED_AT,
  SESSION_UPDATED_AT,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import { agentSessionsService } from "../service";
import { persistSessionChildren } from "./persist-session-children";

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

describe("agentSessionsService child event persistence", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("ISS-4439: forwards the SELECT's MAX(event_created_at) into the UPDATE $5 and reads last_activity_at back from the RETURNING row", async () => {
    const selectedMaxEventAt = new Date("2026-05-20T18:30:00.000Z");
    const returnedLastActivityAt = new Date("2026-05-20T19:00:00.000Z");
    const queryRawUnsafe = vi.fn().mockImplementation((sql: string) => {
      if (String(sql).includes(`UPDATE "session_detail"`)) {
        return Promise.resolve([{ lastActivityAt: returnedLastActivityAt }]);
      }
      return Promise.resolve([
        {
          toolUseCount: 2n,
          errorCount: 1n,
          maxEventCreatedAt: selectedMaxEventAt,
        },
      ]);
    });
    const artifactFindFirst = vi.fn();
    const executeRawUnsafe = vi.fn();
    const otherDbDelegates = {
      artifact: { findFirst: artifactFindFirst },
      agentSessionEvent: { deleteMany: vi.fn() },
      agentSessionTokenUsage: { deleteMany: vi.fn(), createMany: vi.fn() },
      agentSessionTokenEvent: { createMany: vi.fn() },
      agentSessionActivitySegment: {
        findFirst: vi.fn(),
        deleteMany: vi.fn(),
        createMany: vi.fn(),
      },
      agentSessionUsageRollup: { upsert: vi.fn() },
    };
    const tx = {
      $queryRawUnsafe: queryRawUnsafe,
      $executeRawUnsafe: executeRawUnsafe,
      ...otherDbDelegates,
    } as unknown as Parameters<typeof persistSessionChildren>[0];
    const result = await persistSessionChildren(
      tx,
      PERSISTED_SESSION_ARTIFACT_ID,
      "org-1",
      buildSyncedSession({ events: [] }),
      [],
      {
        guardedStatus: SESSION_STATUS.ACTIVE,
        shouldReplace: false,
        shouldUpdateTokenEventCosts: false,
      }
    );

    const seg = otherDbDelegates.agentSessionActivitySegment;
    const tokenUsage = otherDbDelegates.agentSessionTokenUsage;
    const allDbSpies = [
      queryRawUnsafe,
      executeRawUnsafe,
      artifactFindFirst,
      otherDbDelegates.agentSessionEvent.deleteMany,
      tokenUsage.deleteMany,
      tokenUsage.createMany,
      otherDbDelegates.agentSessionTokenEvent.createMany,
      seg.findFirst,
      seg.deleteMany,
      seg.createMany,
      otherDbDelegates.agentSessionUsageRollup.upsert,
    ];
    const totalDbRoundTrips = allDbSpies.reduce(
      (sum, spy) => sum + spy.mock.calls.length,
      0
    );
    expect(totalDbRoundTrips).toBe(2);
    expect(artifactFindFirst).not.toHaveBeenCalled();
    expect(queryRawUnsafe).toHaveBeenCalledTimes(2);
    const [countsSql] = queryRawUnsafe.mock.calls[0] ?? [];
    expect(String(countsSql)).toContain(`MAX("event_created_at")`);
    const [updateSql, ...updateParams] = queryRawUnsafe.mock.calls[1] ?? [];
    expect(String(updateSql)).toContain(`UPDATE "session_detail"`);
    expect(String(updateSql)).toContain(`RETURNING "last_activity_at"`);
    expect(updateParams[1]).toBe(2);
    expect(updateParams[2]).toBe(1);
    expect(updateParams[4]).toEqual(selectedMaxEventAt);
    expect(result.maxEventCreatedAt).toEqual(selectedMaxEventAt);
    expect(result.lastActivityAt).toEqual(returnedLastActivityAt);
  });
  it("FEA-2690: collapses duplicate externalEventIds (last-wins) so the ON CONFLICT upsert cannot crash", async () => {
    const executeRawUnsafe = vi.fn().mockResolvedValue(1);
    const sessionUpdate = vi.fn().mockResolvedValue({});

    installDb({
      computeTarget: {
        findFirst: vi.fn().mockResolvedValue({ id: "target-1" }),
        update: vi.fn().mockResolvedValue({ id: "target-1" }),
      },
      slugCounter: buildSlugCounterMock(),
      sessionDetail: buildDefaultAgentSessionMocks({ update: sessionUpdate }),
      agentSessionEvent: buildDefaultAgentSessionEventMocks(),
      agentSessionTokenUsage: {
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        createMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      $executeRawUnsafe: executeRawUnsafe,
    });

    await agentSessionsService.upsertSessions(
      {
        organizationId: "org-1",
        userId: "user-1",
        computeTargetId: "target-1",
      },
      {
        schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
        batchId: "chunk-batch-dup",
        syncMode: AgentSessionSyncMode.Backfill,
        sessionCount: 1,
        sessions: [
          buildSyncedSession({
            events: [
              {
                externalEventId: "dup-1",
                agentExternalId: "agent-1",
                eventType: "tool_use",
                toolName: "Read",
                summary: null,
                createdAt: SESSION_STARTED_AT.toISOString(),
              },
              {
                externalEventId: "dup-1",
                agentExternalId: "agent-1",
                eventType: "runtime_error",
                toolName: null,
                summary: null,
                createdAt: SESSION_UPDATED_AT.toISOString(),
              },
            ],
          }),
        ],
      }
    );

    expect(executeRawUnsafe).toHaveBeenCalledTimes(1);
    const call = executeRawUnsafe.mock.calls[0] ?? [];
    expect(call).toHaveLength(7);
    const insertSql = String(call[0] ?? "");
    expect(insertSql.match(/gen_random_uuid\(\)/g)).toHaveLength(1);
    expect(executeRawUnsafe).toHaveBeenCalledWith(
      expect.stringContaining(`INSERT INTO "agent_session_events"`),
      PERSISTED_SESSION_ARTIFACT_ID,
      "dup-1",
      "agent-1",
      "runtime_error",
      null,
      SESSION_UPDATED_AT
    );
  });
  it("merges agents with existing session data by external ID", async () => {
    const findUnique = vi.fn().mockResolvedValue({
      agents: [
        {
          externalAgentId: "agent-1",
          name: "main",
          type: "main",
          status: "active",
        },
      ],
      artifact: { status: "active" },
      sessionStartedAt: null,
      sessionUpdatedAt: null,
      sessionEndedAt: null,
      artifactId: PERSISTED_SESSION_ARTIFACT_ID,
    });
    const sessionUpsert = vi
      .fn()
      .mockResolvedValue(persistedSessionDetail(PERSISTED_SESSION_ARTIFACT_ID));

    installDb({
      computeTarget: {
        findFirst: vi.fn().mockResolvedValue({ id: "target-1" }),
        update: vi.fn().mockResolvedValue({ id: "target-1" }),
      },
      slugCounter: buildSlugCounterMock(),
      sessionDetail: buildDefaultAgentSessionMocks({
        findUnique,
        upsert: sessionUpsert,
      }),
      agentSessionEvent: buildDefaultAgentSessionEventMocks(),
      agentSessionTokenUsage: {
        deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        createMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
    });

    await agentSessionsService.upsertSessions(
      {
        organizationId: "org-1",
        userId: "user-1",
        computeTargetId: "target-1",
      },
      {
        schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
        batchId: "chunk-batch-2",
        syncMode: AgentSessionSyncMode.Backfill,
        sessionCount: 1,
        sessions: [
          buildSyncedSession({
            agents: [
              {
                externalAgentId: "agent-2",
                name: "subagent",
                type: "subagent",
                status: "completed",
              },
            ],
          }),
        ],
      }
    );

    const updateArg = sessionUpsert.mock.calls[0][0].update;
    expect(updateArg.agents).toHaveLength(2);
    expect(
      updateArg.agents.map(
        (a: { externalAgentId: string }) => a.externalAgentId
      )
    ).toEqual(["agent-1", "agent-2"]);
  });

  function countsRecomputeTx(
    queryRawUnsafe: ReturnType<typeof vi.fn>,
    eventDeleteMany: ReturnType<typeof vi.fn> = vi.fn()
  ): Parameters<typeof persistSessionChildren>[0] {
    return {
      $queryRawUnsafe: queryRawUnsafe,
      $executeRawUnsafe: vi.fn(),
      artifact: { findFirst: vi.fn() },
      agentSessionEvent: { deleteMany: eventDeleteMany },
      agentSessionTokenUsage: { deleteMany: vi.fn(), createMany: vi.fn() },
      agentSessionTokenEvent: { createMany: vi.fn() },
      agentSessionActivitySegment: {
        findFirst: vi.fn(),
        deleteMany: vi.fn(),
        createMany: vi.fn(),
      },
      agentSessionUsageRollup: { upsert: vi.fn() },
      sessionDetail: { update: vi.fn() },
    } as unknown as Parameters<typeof persistSessionChildren>[0];
  }

  it("shouldReplace:true deletes existing event rows scoped to the owning org before re-inserting", async () => {
    const deleteMany = vi.fn().mockResolvedValue({ count: 3 });
    const queryRawUnsafe = vi.fn().mockImplementation((sql: string) => {
      if (String(sql).includes(`UPDATE "session_detail"`)) {
        return Promise.resolve([{ lastActivityAt: null }]);
      }
      return Promise.resolve([
        { toolUseCount: 0n, errorCount: 0n, maxEventCreatedAt: null },
      ]);
    });
    const tx = countsRecomputeTx(queryRawUnsafe, deleteMany);

    await persistSessionChildren(
      tx,
      PERSISTED_SESSION_ARTIFACT_ID,
      "org-1",
      buildSyncedSession({ events: [] }),
      [],
      {
        guardedStatus: SESSION_STATUS.ACTIVE,
        shouldReplace: true,
        shouldUpdateTokenEventCosts: false,
      }
    );

    expect(deleteMany).toHaveBeenCalledTimes(1);
    expect(deleteMany).toHaveBeenCalledWith({
      where: {
        agentSessionId: PERSISTED_SESSION_ARTIFACT_ID,
        session: { artifact: { organizationId: "org-1" } },
      },
    });
  });

  it("recomputes zero counts when the counts SELECT returns no row at all", async () => {
    const queryRawUnsafe = vi.fn().mockImplementation((sql: string) => {
      if (String(sql).includes(`UPDATE "session_detail"`)) {
        return Promise.resolve([{ lastActivityAt: null }]);
      }
      return Promise.resolve([]);
    });
    const tx = countsRecomputeTx(queryRawUnsafe);

    const result = await persistSessionChildren(
      tx,
      PERSISTED_SESSION_ARTIFACT_ID,
      "org-1",
      buildSyncedSession({ events: [] }),
      [],
      {
        guardedStatus: SESSION_STATUS.ACTIVE,
        shouldReplace: false,
        shouldUpdateTokenEventCosts: false,
      }
    );

    expect(queryRawUnsafe).toHaveBeenCalledTimes(2);
    const updateParams = queryRawUnsafe.mock.calls[1] ?? [];
    expect(updateParams[2]).toBe(0);
    expect(updateParams[3]).toBe(0);
    expect(result.maxEventCreatedAt).toBeNull();
  });

  it("writes a null startedAt bind when the session's startedAt does not parse into a valid Date", async () => {
    const queryRawUnsafe = vi.fn().mockImplementation((sql: string) => {
      if (String(sql).includes(`UPDATE "session_detail"`)) {
        return Promise.resolve([{ lastActivityAt: null }]);
      }
      return Promise.resolve([
        { toolUseCount: 0n, errorCount: 0n, maxEventCreatedAt: null },
      ]);
    });
    const tx = countsRecomputeTx(queryRawUnsafe);

    await persistSessionChildren(
      tx,
      PERSISTED_SESSION_ARTIFACT_ID,
      "org-1",
      buildSyncedSession({ events: [], startedAt: "not-a-date" }),
      [],
      {
        guardedStatus: SESSION_STATUS.ACTIVE,
        shouldReplace: false,
        shouldUpdateTokenEventCosts: false,
      }
    );

    const updateParams = queryRawUnsafe.mock.calls[1] ?? [];
    expect(updateParams[4]).toBeNull();
  });
});
