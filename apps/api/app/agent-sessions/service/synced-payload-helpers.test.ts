import { SESSION_DETAIL_EVENT_MAX_ROWS } from "@repo/api/src/types/agent-session-detail-limits";
import { describe, expect, it } from "vitest";
import { buildPersistedAgent } from "@/__tests__/support/agent-sessions/service.test-harness";
import { JsonArrayIncompleteReason } from "./coercion";
import {
  normalizeTokenUsage,
  sumTokenUsage,
  toAttribution,
  toBoundedDetailEvents,
  toSyncedAgentRoster,
  toTokenUsageBreakdown,
} from "./synced-payload";

function usage(
  model: string,
  overrides: Partial<{
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    cacheWrite5mTokens: number | null;
    cacheWrite1hTokens: number | null;
    estimatedCostUsd: number;
  }> = {}
) {
  return {
    model,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    cacheWrite5mTokens: null,
    cacheWrite1hTokens: null,
    estimatedCostUsd: 0,
    ...overrides,
  };
}

describe("toSyncedAgentRoster", () => {
  it("keeps the readable members of a mixed roster and counts only the unreadable ones", () => {
    const roster = toSyncedAgentRoster([
      buildPersistedAgent({ externalAgentId: "agent-a" }),
      { missing: "fields" },
      buildPersistedAgent({ externalAgentId: "agent-b" }),
    ]);

    expect(roster.agents.map((agent) => agent.externalAgentId)).toEqual([
      "agent-a",
      "agent-b",
    ]);
    expect(roster.incomplete).toEqual({
      reason: JsonArrayIncompleteReason.UnreadableMembers,
      unreadableMembers: 1,
    });
  });

  it("reports an unreadable roster instead of an empty one, so it cannot contradict a stored agentCount", () => {
    const allCorrupt = toSyncedAgentRoster([
      { missing: "fields" },
      { also: "missing" },
    ]);
    expect(allCorrupt.agents).toEqual([]);
    expect(allCorrupt.incomplete).toEqual({
      reason: JsonArrayIncompleteReason.UnreadableMembers,
      unreadableMembers: 2,
    });

    const notAnArray = toSyncedAgentRoster({ not: "an array" });
    expect(notAnArray.agents).toEqual([]);
    expect(notAnArray.incomplete).toEqual({
      reason: JsonArrayIncompleteReason.UnreadableValue,
    });
  });

  it("makes every incomplete read truthy, so an unknowable loss cannot be mistaken for a whole roster", () => {
    const unknowable = toSyncedAgentRoster({ not: "an array" });
    const partial = toSyncedAgentRoster([
      buildPersistedAgent({ externalAgentId: "agent-a" }),
      { missing: "fields" },
    ]);

    expect(Boolean(unknowable.incomplete)).toBe(true);
    expect(Boolean(partial.incomplete)).toBe(true);
    expect(Boolean(toSyncedAgentRoster([]).incomplete)).toBe(false);
    expect(Boolean(toSyncedAgentRoster(null).incomplete)).toBe(false);
  });

  it("distinguishes an absent roster from a corrupt one", () => {
    expect(toSyncedAgentRoster(null)).toEqual({ agents: [] });
    expect("incomplete" in toSyncedAgentRoster(null)).toBe(false);
    expect(toSyncedAgentRoster(undefined)).toEqual({ agents: [] });
    expect(toSyncedAgentRoster([])).toEqual({ agents: [] });
    expect(
      "incomplete" in
        toSyncedAgentRoster([
          buildPersistedAgent({ externalAgentId: "agent-a" }),
        ])
    ).toBe(false);
  });
});

describe("toTokenUsageBreakdown", () => {
  it("coerces bigint columns and preserves null as 'never reported' for the TTL split", () => {
    const [row] = toTokenUsageBreakdown([
      {
        model: "claude-sonnet-4-5",
        inputTokens: 10n,
        outputTokens: 20n,
        cacheReadTokens: 30n,
        cacheWriteTokens: 40n,
        cacheWrite5mTokens: null,
        cacheWrite1hTokens: null,
        estimatedCost: 1.5,
      },
    ] as unknown as Parameters<typeof toTokenUsageBreakdown>[0]);

    expect(row).toMatchObject({
      model: "claude-sonnet-4-5",
      inputTokens: 10,
      outputTokens: 20,
      cacheReadTokens: 30,
      cacheWriteTokens: 40,
      estimatedCostUsd: 1.5,
    });
    expect(row.cacheWrite5mTokens).toBeNull();
    expect(row.cacheWrite1hTokens).toBeNull();
  });

  it("coerces a present TTL split to numbers", () => {
    const [row] = toTokenUsageBreakdown([
      {
        model: "m",
        inputTokens: 0n,
        outputTokens: 0n,
        cacheReadTokens: 0n,
        cacheWriteTokens: 100n,
        cacheWrite5mTokens: 60n,
        cacheWrite1hTokens: 40n,
        estimatedCost: 0,
      },
    ] as unknown as Parameters<typeof toTokenUsageBreakdown>[0]);

    expect(row.cacheWrite5mTokens).toBe(60);
    expect(row.cacheWrite1hTokens).toBe(40);
  });
});

describe("normalizeTokenUsage", () => {
  it("sums rows that share a model", () => {
    const [row] = normalizeTokenUsage([
      usage("m", { inputTokens: 10, outputTokens: 1, estimatedCostUsd: 0.5 }),
      usage("m", { inputTokens: 5, outputTokens: 2, estimatedCostUsd: 0.25 }),
    ]);

    expect(row).toMatchObject({
      model: "m",
      inputTokens: 15,
      outputTokens: 3,
      estimatedCostUsd: 0.75,
    });
  });

  it("keeps distinct models separate", () => {
    const rows = normalizeTokenUsage([
      usage("a", { inputTokens: 1 }),
      usage("b", { inputTokens: 2 }),
    ]);

    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.model).sort()).toEqual(["a", "b"]);
  });

  it("leaves the TTL split absent when NEITHER side reported one", () => {
    const [row] = normalizeTokenUsage([
      usage("m", { cacheWriteTokens: 10 }),
      usage("m", { cacheWriteTokens: 5 }),
    ]);

    expect(row.cacheWrite5mTokens).toBeNull();
    expect(row.cacheWrite1hTokens).toBeNull();
  });

  it("materializes the TTL split when EITHER side reported one, treating the absent side as 0", () => {
    const [row] = normalizeTokenUsage([
      usage("m", { cacheWriteTokens: 10 }),
      usage("m", {
        cacheWriteTokens: 5,
        cacheWrite5mTokens: 3,
        cacheWrite1hTokens: 2,
      }),
    ]);

    expect(row.cacheWrite5mTokens).toBe(3);
    expect(row.cacheWrite1hTokens).toBe(2);
  });

  it("does not mutate the caller's rows", () => {
    const first = usage("m", { inputTokens: 10 });
    normalizeTokenUsage([first, usage("m", { inputTokens: 5 })]);

    expect(first.inputTokens).toBe(10);
  });

  it("returns an empty array for no rows", () => {
    expect(normalizeTokenUsage([])).toEqual([]);
  });
});

describe("toAttribution", () => {
  it("returns null when every attribution field is null", () => {
    expect(
      toAttribution({
        repositoryFullName: null,
        worktreePath: null,
      })
    ).toBeNull();
  });

  it("returns the record when any single field is populated", () => {
    expect(
      toAttribution({
        repositoryFullName: null,
        worktreePath: "/work/repo",
      })
    ).toEqual({ worktreePath: "/work/repo", repositoryFullName: null });
  });

  it("serves neither retired lineage key, even from a record that carries them", () => {
    const record = {
      repositoryFullName: null,
      worktreePath: null,
      sourceArtifactId: "FEA-1704",
      baseBranch: "main",
    };
    expect(toAttribution(record)).toBeNull();
  });
});

describe("sumTokenUsage", () => {
  it("folds to zeros for an empty set", () => {
    expect(sumTokenUsage([])).toEqual({
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      estimatedCost: 0,
    });
  });

  it("accumulates across rows and treats an ABSENT cost as 0", () => {
    expect(
      sumTokenUsage([
        usage("a", {
          inputTokens: 1,
          outputTokens: 2,
          cacheReadTokens: 3,
          cacheWriteTokens: 4,
          estimatedCostUsd: 1.25,
        }),
        usage("b", {
          inputTokens: 10,
          outputTokens: 20,
          cacheReadTokens: 30,
          cacheWriteTokens: 40,
          estimatedCostUsd: undefined,
        }),
      ])
    ).toEqual({
      inputTokens: 11,
      outputTokens: 22,
      cacheReadTokens: 33,
      cacheWriteTokens: 44,
      estimatedCost: 1.25,
    });
  });
});

describe("toBoundedDetailEvents", () => {
  const eventRow = (n: number) => ({
    externalEventId: `e${n}`,
    agentExternalId: null,
    eventType: "tool_use",
    toolName: null,
    eventCreatedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, n % 60)),
  });
  const rows = (count: number) =>
    Array.from({ length: count }, (_, i) =>
      eventRow(i)
    ) as unknown as Parameters<typeof toBoundedDetailEvents>[0];

  it("omits the truncation flag entirely when the stream is complete", () => {
    const { events, truncation } = toBoundedDetailEvents(rows(3));

    expect(events).toHaveLength(3);
    expect(truncation).toEqual({});
    expect("eventsTruncated" in truncation).toBe(false);
  });

  it("maps the row shape onto the served event contract", () => {
    const { events } = toBoundedDetailEvents(rows(1));

    expect(events[0]).toEqual({
      externalEventId: "e0",
      agentExternalId: null,
      eventType: "tool_use",
      toolName: null,
      createdAt: "2026-01-01T00:00:00.000Z",
    });
  });

  it("is NOT truncated at exactly the cap", () => {
    const { events, truncation } = toBoundedDetailEvents(
      rows(SESSION_DETAIL_EVENT_MAX_ROWS)
    );

    expect(events).toHaveLength(SESSION_DETAIL_EVENT_MAX_ROWS);
    expect(truncation).toEqual({});
  });

  it("bounds back to the cap and reports truncation one row past it", () => {
    const { events, truncation } = toBoundedDetailEvents(
      rows(SESSION_DETAIL_EVENT_MAX_ROWS + 1)
    );

    expect(events).toHaveLength(SESSION_DETAIL_EVENT_MAX_ROWS);
    expect(truncation).toEqual({ eventsTruncated: true });
    expect(events[0].externalEventId).toBe("e0");
  });
});
