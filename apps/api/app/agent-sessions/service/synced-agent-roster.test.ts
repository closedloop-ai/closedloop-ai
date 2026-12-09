import { log } from "@repo/observability/log";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildAgentSessionDbMock,
  buildPersistedAgent,
  buildSessionDetailRecord,
  installDb,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import { FIXED_WINDOW_EMISSION_WINDOW_MS } from "@/lib/observability/fixed-window-emission-throttle";
import { agentSessionsService } from "../service";
import {
  CORRUPT_AGENT_ROSTER_EVENT,
  CORRUPT_AGENT_ROSTER_ORG_EMISSION_BUDGET,
  CorruptAgentRosterReason,
  corruptAgentRosterOrgBudget,
  corruptAgentRosterThrottle,
} from "./synced-agent-roster-telemetry";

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

vi.mock("@repo/observability/log", async () => {
  const { createLogMockModule } = await import(
    "@/__tests__/fixtures/mock-modules"
  );
  return createLogMockModule();
});

function corruptRosterEmissions() {
  return vi
    .mocked(log.warn)
    .mock.calls.filter(([event]) => event === CORRUPT_AGENT_ROSTER_EVENT);
}

const ORGANIZATION_ID = "org-1";

function isFalselyComplete(detail: Awaited<ReturnType<typeof readDetail>>) {
  return (
    detail != null &&
    detail.agentCount > 0 &&
    detail.agents.length === 0 &&
    detail.rosterIncomplete == null
  );
}

function installDetail(agents: unknown, agentCount: number) {
  const record = buildSessionDetailRecord({ agents, agentCount });
  installDb({
    sessionDetail: buildAgentSessionDbMock({
      findFirst: vi.fn().mockResolvedValue(record),
      findUnique: vi.fn().mockResolvedValue(record),
    }),
  });
  return record;
}

function readDetail() {
  return agentSessionsService.findSessionDetail({
    organizationId: ORGANIZATION_ID,
    id: String(buildSessionDetailRecord().artifactId),
  });
}

describe("findSessionDetail agent roster integrity (ISS-6890)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    corruptAgentRosterThrottle.clear();
    corruptAgentRosterOrgBudget.clear();
  });

  it("serves the readable members of a corrupt roster instead of collapsing the whole population", async () => {
    installDetail(
      [
        buildPersistedAgent({ externalAgentId: "agent-1" }),
        { externalAgentId: "agent-2", name: "" },
        buildPersistedAgent({ externalAgentId: "agent-3" }),
      ],
      3
    );

    const detail = await readDetail();

    expect(detail?.agents.map((agent) => agent.externalAgentId)).toEqual([
      "agent-1",
      "agent-3",
    ]);
    expect(detail?.rosterIncomplete).toEqual({ unreadableAgents: 1 });
    expect(detail?.agentCount).toBe(3);
  });

  it("marks a fully unreadable roster incomplete rather than serving it as empty", async () => {
    installDetail([{ externalAgentId: "agent-2", name: "" }], 1);

    const detail = await readDetail();

    expect(detail?.agents).toEqual([]);
    expect(detail?.agentCount).toBe(1);
    expect(detail?.rosterIncomplete).toEqual({ unreadableAgents: 1 });
    expect(isFalselyComplete(detail)).toBe(false);
  });

  it("marks a roster whose stored blob is not an array incomplete, with the member count UNKNOWN", async () => {
    installDetail({ not: "an array" }, 3);

    const detail = await readDetail();

    expect(detail?.agents).toEqual([]);
    expect(Boolean(detail?.rosterIncomplete)).toBe(true);
    expect(detail?.rosterIncomplete?.unreadableAgents).toBeNull();
    expect(isFalselyComplete(detail)).toBe(false);
    expect(log.warn).toHaveBeenCalledWith(
      CORRUPT_AGENT_ROSTER_EVENT,
      expect.objectContaining({
        reason: CorruptAgentRosterReason.UnreadableBlob,
        readableAgents: 0,
        unreadableAgents: null,
      })
    );
  });

  it("omits the incompleteness field entirely when the roster is whole", async () => {
    installDetail([buildPersistedAgent({ externalAgentId: "agent-1" })], 1);

    const detail = await readDetail();

    expect(detail?.agents).toHaveLength(1);
    expect(detail && "rosterIncomplete" in detail).toBe(false);
  });

  it("routes the corruption to the monitored structured-log event with the session and roster context", async () => {
    const record = installDetail(
      [
        buildPersistedAgent({ externalAgentId: "agent-1" }),
        { externalAgentId: "agent-2", name: "" },
        buildPersistedAgent({ externalAgentId: "agent-3" }),
      ],
      3
    );

    await readDetail();

    expect(log.warn).toHaveBeenCalledWith(
      CORRUPT_AGENT_ROSTER_EVENT,
      expect.objectContaining({
        reason: CorruptAgentRosterReason.UnreadableMembers,
        organizationId: ORGANIZATION_ID,
        sessionId: record.artifactId,
        agentCount: 3,
        readableAgents: 2,
        unreadableAgents: 1,
        occurrences: 1,
      })
    );
  });

  it("stays silent on a clean roster, so the event measures corruption and not read traffic", async () => {
    installDetail([buildPersistedAgent({ externalAgentId: "agent-1" })], 1);

    await readDetail();

    expect(corruptRosterEmissions()).toHaveLength(0);
  });

  it("does not report an absent roster as corrupt", async () => {
    installDetail(null, 0);

    const detail = await readDetail();

    expect(detail?.agents).toEqual([]);
    expect(detail && "rosterIncomplete" in detail).toBe(false);
    expect(corruptRosterEmissions()).toHaveLength(0);
  });

  it("emits ONCE for a corrupt session re-read many times, instead of once per request", async () => {
    const READ_COUNT = 25;
    installDetail(
      [
        buildPersistedAgent({ externalAgentId: "agent-1" }),
        { externalAgentId: "agent-2", name: "" },
      ],
      2
    );

    for (let i = 0; i < READ_COUNT; i += 1) {
      await readDetail();
    }

    expect(corruptRosterEmissions()).toHaveLength(1);
  });

  it("marks a NULL roster incomplete when the session's own agentCount says agents ran", async () => {
    installDetail(null, 3);

    const detail = await readDetail();

    expect(detail?.agents).toEqual([]);
    expect(detail?.agentCount).toBe(3);
    expect(detail?.rosterIncomplete).toEqual({ unreadableAgents: 3 });
    expect(isFalselyComplete(detail)).toBe(false);
    expect(log.warn).toHaveBeenCalledWith(
      CORRUPT_AGENT_ROSTER_EVENT,
      expect.objectContaining({
        reason: CorruptAgentRosterReason.CountShortfall,
        readableAgents: 0,
        unreadableAgents: 3,
      })
    );
  });

  it("marks an EMPTY stored roster incomplete when the session's own agentCount is positive", async () => {
    installDetail([], 2);

    const detail = await readDetail();

    expect(detail?.agents).toEqual([]);
    expect(detail?.rosterIncomplete).toEqual({ unreadableAgents: 2 });
    expect(isFalselyComplete(detail)).toBe(false);
  });

  it("marks a SHORT but entirely valid roster incomplete against the larger stored count", async () => {
    installDetail(
      [
        buildPersistedAgent({ externalAgentId: "agent-1" }),
        buildPersistedAgent({ externalAgentId: "agent-2" }),
      ],
      5
    );

    const detail = await readDetail();

    expect(detail?.agents).toHaveLength(2);
    expect(detail?.rosterIncomplete).toEqual({ unreadableAgents: 3 });
  });

  it("does not invent incompleteness when the roster holds at least as many members as the count", async () => {
    installDetail(
      [
        buildPersistedAgent({ externalAgentId: "agent-1" }),
        buildPersistedAgent({ externalAgentId: "agent-2" }),
      ],
      1
    );

    const detail = await readDetail();

    expect(detail?.agents).toHaveLength(2);
    expect(detail && "rosterIncomplete" in detail).toBe(false);
    expect(corruptRosterEmissions()).toHaveLength(0);
  });

  it("reports the LARGER loss when the blob is short AND a member is unreadable", async () => {
    installDetail(
      [
        buildPersistedAgent({ externalAgentId: "agent-1" }),
        { externalAgentId: "agent-2", name: "" },
      ],
      4
    );

    const detail = await readDetail();

    expect(detail?.agents).toHaveLength(1);
    expect(detail?.rosterIncomplete).toEqual({ unreadableAgents: 3 });
    expect(log.warn).toHaveBeenCalledWith(
      CORRUPT_AGENT_ROSTER_EVENT,
      expect.objectContaining({
        reason: CorruptAgentRosterReason.UnreadableMembers,
      })
    );
  });

  it("bounds emissions when a caller cycles MORE distinct sessions than the throttle keyspace holds", async () => {
    const SESSIONS = CORRUPT_AGENT_ROSTER_ORG_EMISSION_BUDGET + 1;

    for (let index = 0; index < SESSIONS; index += 1) {
      const record = buildSessionDetailRecord({
        artifactId: `churn-session-${index}`,
        agents: [{ externalAgentId: "agent-2", name: "" }],
        agentCount: 1,
      });
      installDb({
        sessionDetail: buildAgentSessionDbMock({
          findFirst: vi.fn().mockResolvedValue(record),
          findUnique: vi.fn().mockResolvedValue(record),
        }),
      });
      await agentSessionsService.findSessionDetail({
        organizationId: ORGANIZATION_ID,
        id: String(record.artifactId),
      });
    }

    expect(corruptRosterEmissions()).toHaveLength(
      CORRUPT_AGENT_ROSTER_ORG_EMISSION_BUDGET
    );
  });

  it("keeps the budget-suppressed reads countable rather than dropping them", async () => {
    const SESSIONS = CORRUPT_AGENT_ROSTER_ORG_EMISSION_BUDGET + 3;
    for (let index = 0; index < SESSIONS; index += 1) {
      const record = buildSessionDetailRecord({
        artifactId: `budget-session-${index}`,
        agents: [{ externalAgentId: "agent-2", name: "" }],
        agentCount: 1,
      });
      installDb({
        sessionDetail: buildAgentSessionDbMock({
          findFirst: vi.fn().mockResolvedValue(record),
          findUnique: vi.fn().mockResolvedValue(record),
        }),
      });
      await agentSessionsService.findSessionDetail({
        organizationId: ORGANIZATION_ID,
        id: String(record.artifactId),
      });
    }

    const scope = {
      organizationId: ORGANIZATION_ID,
      reason: CorruptAgentRosterReason.UnreadableMembers,
    };
    const rollover = corruptAgentRosterOrgBudget.record(
      [scope.organizationId, scope.reason].join("|"),
      scope,
      Date.now() + FIXED_WINDOW_EMISSION_WINDOW_MS
    );

    expect(rollover.flushedSuppressedCount).toBe(3);
  });

  it("keeps the suppressed reads countable rather than dropping them", async () => {
    const flushed: number[] = [];
    installDetail([{ externalAgentId: "agent-2", name: "" }], 1);

    await readDetail();
    await readDetail();
    await readDetail();

    const parts = {
      organizationId: ORGANIZATION_ID,
      sessionId: String(buildSessionDetailRecord().artifactId),
      reason: CorruptAgentRosterReason.UnreadableMembers,
    };
    const key = [parts.organizationId, parts.sessionId, parts.reason].join("|");
    const rollover = corruptAgentRosterThrottle.record(
      key,
      parts,
      Date.now() + FIXED_WINDOW_EMISSION_WINDOW_MS
    );
    flushed.push(rollover.flushedSuppressedCount);

    expect(flushed).toEqual([2]);
  });
});
