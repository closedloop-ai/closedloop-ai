import { log } from "@repo/observability/log";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  EmissionRollupCause,
  FIXED_WINDOW_EMISSION_MAX_ENTRIES,
  FIXED_WINDOW_EMISSION_WINDOW_MS,
} from "@/lib/observability/fixed-window-emission-throttle";
import {
  CORRUPT_AGENT_ROSTER_EVENT,
  CORRUPT_AGENT_ROSTER_ORG_EMISSION_BUDGET,
  CorruptAgentRosterReason,
  corruptAgentRosterOrgBudget,
  corruptAgentRosterThrottle,
} from "./synced-agent-roster-telemetry";

vi.mock("@repo/observability/log", async () => {
  const { createLogMockModule } = await import(
    "@/__tests__/fixtures/mock-modules"
  );
  return createLogMockModule();
});

const ORGANIZATION_ID = "org-7360";
const SESSION_ID = "session-7360";
const KEY_DELIMITER = "|";

type RosterParts = {
  organizationId: string;
  sessionId: string;
  reason: CorruptAgentRosterReason;
};

function buildParts(sessionId: string): RosterParts {
  return {
    organizationId: ORGANIZATION_ID,
    sessionId,
    reason: CorruptAgentRosterReason.UnreadableMembers,
  };
}

function keyFor(parts: RosterParts): string {
  return [parts.organizationId, parts.sessionId, parts.reason].join(
    KEY_DELIMITER
  );
}

type RosterScope = {
  organizationId: string;
  reason: CorruptAgentRosterReason;
};

function buildScope(organizationId: string): RosterScope {
  return {
    organizationId,
    reason: CorruptAgentRosterReason.UnreadableMembers,
  };
}

function scopeKeyFor(scope: RosterScope): string {
  return [scope.organizationId, scope.reason].join(KEY_DELIMITER);
}

function rollups(): [string, Record<string, unknown>][] {
  const calls = vi.mocked(log.warn).mock.calls as unknown as [
    string,
    Record<string, unknown>,
  ][];
  return calls.filter(([event]) => event === CORRUPT_AGENT_ROSTER_EVENT);
}

describe("corrupt-roster rollup cause (ISS-7360)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    corruptAgentRosterThrottle.clear();
    corruptAgentRosterOrgBudget.clear();
  });

  it("stamps a drained rollup as expiry, not as an eviction that never happened", () => {
    const parts = buildParts(SESSION_ID);

    for (let index = 0; index < 4; index += 1) {
      corruptAgentRosterThrottle.record(keyFor(parts), parts, index);
    }
    expect(rollups()).toHaveLength(0);

    corruptAgentRosterThrottle.drainExpired(
      FIXED_WINDOW_EMISSION_WINDOW_MS * 2
    );

    expect(rollups()).toHaveLength(1);
    expect(rollups()[0][1]).toEqual({
      organizationId: ORGANIZATION_ID,
      sessionId: SESSION_ID,
      reason: CorruptAgentRosterReason.UnreadableMembers,
      occurrences: 3,
      aggregated: true,
      flushedBy: EmissionRollupCause.Expiry,
    });
  });

  it("stamps an LRU-evicted rollup as eviction", () => {
    const victim = buildParts(SESSION_ID);

    corruptAgentRosterThrottle.record(keyFor(victim), victim, 0);
    corruptAgentRosterThrottle.record(keyFor(victim), victim, 1);
    corruptAgentRosterThrottle.record(keyFor(victim), victim, 2);

    for (let index = 0; index < FIXED_WINDOW_EMISSION_MAX_ENTRIES; index += 1) {
      const intruder = buildParts(`session-intruder-${index}`);
      corruptAgentRosterThrottle.record(keyFor(intruder), intruder, 3);
    }

    expect(corruptAgentRosterThrottle.size).toBe(
      FIXED_WINDOW_EMISSION_MAX_ENTRIES
    );

    expect(rollups()).toHaveLength(1);
    expect(rollups()[0][1]).toEqual({
      organizationId: ORGANIZATION_ID,
      sessionId: SESSION_ID,
      reason: CorruptAgentRosterReason.UnreadableMembers,
      occurrences: 2,
      aggregated: true,
      flushedBy: EmissionRollupCause.Eviction,
    });
  });

  it("stamps the org budget's drained rollup as expiry, with no sessionId", () => {
    const scope = buildScope(ORGANIZATION_ID);

    for (
      let index = 0;
      index < CORRUPT_AGENT_ROSTER_ORG_EMISSION_BUDGET + 2;
      index += 1
    ) {
      corruptAgentRosterOrgBudget.record(scopeKeyFor(scope), scope, index);
    }

    corruptAgentRosterOrgBudget.drainExpired(
      FIXED_WINDOW_EMISSION_WINDOW_MS * 2
    );

    expect(rollups()).toHaveLength(1);
    expect(rollups()[0][1]).toEqual({
      organizationId: ORGANIZATION_ID,
      reason: CorruptAgentRosterReason.UnreadableMembers,
      occurrences: 2,
      aggregated: true,
      flushedBy: EmissionRollupCause.Expiry,
    });
  });

  it("stamps the org budget's LRU-evicted rollup as eviction", () => {
    const victim = buildScope(ORGANIZATION_ID);

    for (
      let index = 0;
      index < CORRUPT_AGENT_ROSTER_ORG_EMISSION_BUDGET + 2;
      index += 1
    ) {
      corruptAgentRosterOrgBudget.record(scopeKeyFor(victim), victim, index);
    }
    expect(corruptAgentRosterOrgBudget.size).toBe(1);
    expect(rollups()).toHaveLength(0);

    for (let index = 0; index < FIXED_WINDOW_EMISSION_MAX_ENTRIES; index += 1) {
      const intruder = buildScope(`org-intruder-${index}`);
      corruptAgentRosterOrgBudget.record(scopeKeyFor(intruder), intruder, 3);
    }

    expect(corruptAgentRosterOrgBudget.size).toBe(
      FIXED_WINDOW_EMISSION_MAX_ENTRIES
    );

    expect(rollups()).toHaveLength(1);
    expect(rollups()[0][1]).toEqual({
      organizationId: ORGANIZATION_ID,
      reason: CorruptAgentRosterReason.UnreadableMembers,
      occurrences: 2,
      aggregated: true,
      flushedBy: EmissionRollupCause.Eviction,
    });
  });
});
