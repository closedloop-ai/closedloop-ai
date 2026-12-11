import assert from "node:assert/strict";
import {
  AgentComponentInvocationKind,
  AgentComponentInvocationUsageMeasurement,
} from "@repo/api/src/types/agent-component-invocation";
import { describe, test } from "vitest";
import {
  type AgentComponentInvocationCandidate,
  insertInvocationRows,
  invocationTelemetryColumns,
  NO_INVOCATION_TELEMETRY,
} from "../src/main/database/component-invocation-row-writer.js";
import { deriveAgentComponentInvocationCandidates } from "../src/main/database/component-invocations.js";
import { estimateTokenCost } from "../src/shared/token-cost.js";
import { makeSession } from "./normalized-session-test-utils.js";

const NOW = "2026-08-19T12:00:00.000Z";
const MAIN_AGENT = "main-agent";
const AT = "2026-08-19T09:00:00.000Z";
const REVIEWER = "019ec93a-b1f0-7140-b416-5e653d85dd67";
const EXPLORER = "019ec93a-b1f0-7140-b416-5e653d85dd68";

function session() {
  return makeSession({
    sessionId: "iss7261-session",
    subagents: [
      { id: REVIEWER, name: "review-soul", type: "review-soul", startedAt: AT },
      { id: EXPLORER, name: "Explore", type: "Explore", startedAt: AT },
    ],
    tokenSeries: [
      {
        timestamp: AT,
        model: "claude-opus-4-1",
        input: 500_000,
        output: 9000,
        cacheRead: 0,
        cacheWrite: 0,
      },
      {
        timestamp: AT,
        model: "claude-opus-4-1",
        input: 1200,
        output: 300,
        cacheRead: 400,
        cacheWrite: 100,
        subagentId: REVIEWER,
      },
      {
        timestamp: AT,
        model: "claude-sonnet-4-5",
        input: 800,
        output: 60,
        cacheRead: 0,
        cacheWrite: 0,
        subagentId: EXPLORER,
      },
      {
        timestamp: AT,
        model: "claude-sonnet-4-5",
        input: 300,
        output: 40,
        cacheRead: 0,
        cacheWrite: 0,
        subagentId: REVIEWER,
      },
    ],
  });
}

function subagentCandidates() {
  return deriveAgentComponentInvocationCandidates(session(), MAIN_AGENT, NOW)
    .filter(
      (candidate) =>
        candidate.componentKind === AgentComponentInvocationKind.Subagent
    )
    .reduce(
      (byKey, candidate) => byKey.set(candidate.componentKey, candidate),
      new Map<
        string,
        ReturnType<typeof deriveAgentComponentInvocationCandidates>[number]
      >()
    );
}

describe("per-subagent invocation telemetry (ISS-7261)", () => {
  test("each subagent carries its own measured tokens, never the session's", () => {
    const explorer = subagentCandidates().get("Explore");

    assert.equal(
      explorer?.usageMeasurement,
      AgentComponentInvocationUsageMeasurement.Measured
    );
    assert.equal(explorer?.model, "claude-sonnet-4-5");
    assert.equal(explorer?.inputTokens, 800);
    assert.equal(explorer?.outputTokens, 60);
  });

  test("a subagent served by two models sums both, names neither, and prices each turn", () => {
    const reviewer = subagentCandidates().get("review-soul");

    assert.equal(reviewer?.inputTokens, 1500);
    assert.equal(reviewer?.outputTokens, 340);
    assert.equal(reviewer?.cacheReadTokens, 400);
    assert.equal(reviewer?.cacheWriteTokens, 100);
    assert.equal(reviewer?.model, null);
    const opusTurn = estimateTokenCost({
      model: "claude-opus-4-1",
      inputTokens: 1200,
      outputTokens: 300,
      cacheReadTokens: 400,
      cacheWriteTokens: 100,
      observedAt: AT,
    });
    const sonnetTurn = estimateTokenCost({
      model: "claude-sonnet-4-5",
      inputTokens: 300,
      outputTokens: 40,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      observedAt: AT,
    });
    assert.equal(typeof opusTurn?.costUsd, "number");
    assert.equal(typeof sonnetTurn?.costUsd, "number");
    assert.equal(
      reviewer?.estimatedCost,
      (opusTurn?.costUsd ?? 0) + (sonnetTurn?.costUsd ?? 0)
    );
    assert.equal(
      reviewer?.usageMeasurement,
      AgentComponentInvocationUsageMeasurement.Measured
    );
  });

  test("a single-model subagent is priced, and priced above zero", () => {
    const explorer = subagentCandidates().get("Explore");

    assert.equal(typeof explorer?.estimatedCost, "number");
    assert.ok(
      (explorer?.estimatedCost ?? 0) > 0,
      "measured tokens on a priceable model must not cost 0"
    );
  });
});

describe("invocationTelemetryColumns bad-data refusal (ISS-7261)", () => {
  test("withholds the WHOLE row when a count is corrupt", () => {
    assert.deepEqual(
      invocationTelemetryColumns({
        usage: {
          model: "claude-opus-4-1",
          inputTokens: -1,
          outputTokens: 10,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        },
        invokedAt: AT,
        sessionId: "iss7261-session",
      }),
      {
        model: null,
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        cacheWriteTokens: null,
        estimatedCost: null,
        usageMeasurement: null,
        usageRefusedCorruptCounts: true,
      }
    );
  });

  test("still measures a genuine zero-count row", () => {
    const columns = invocationTelemetryColumns({
      usage: {
        model: "claude-opus-4-1",
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
      invokedAt: AT,
      sessionId: "iss7261-session",
    });

    assert.equal(
      columns.usageMeasurement,
      AgentComponentInvocationUsageMeasurement.Measured
    );
    assert.equal(columns.inputTokens, 0);
    assert.equal(columns.usageRefusedCorruptCounts, undefined);
  });
});

describe("unpriceable models report unknown, not a floor (ISS-7261)", () => {
  test("a model only the fallback tier can price keeps its counts and no cost", () => {
    const columns = invocationTelemetryColumns({
      usage: {
        model: "claude-sonnet-4-99-not-in-the-table",
        inputTokens: 800,
        outputTokens: 60,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
      invokedAt: AT,
      sessionId: "iss7261-session",
    });

    assert.equal(columns.estimatedCost, null);
    assert.equal(columns.inputTokens, 800);
    assert.equal(
      columns.usageMeasurement,
      AgentComponentInvocationUsageMeasurement.Measured
    );
  });
});

describe("the corrupt-count refusal is reported, not swallowed (ISS-7261)", () => {
  test("insertInvocationRows tells its required logger how many rows it withheld", async () => {
    const messages: string[] = [];
    const candidate = {
      ...baseInvocationCandidate(),
      ...invocationTelemetryColumns({
        usage: {
          model: "claude-opus-4-1",
          inputTokens: Number.POSITIVE_INFINITY,
          outputTokens: 1,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        },
        invokedAt: AT,
        sessionId: "iss7261-session",
      }),
    };

    await insertInvocationRows(
      stubTransaction(),
      "iss7261-session",
      [candidate],
      (message) => messages.push(message)
    );

    assert.equal(
      messages.filter((message) =>
        message.includes("withheld measured telemetry on 1 row")
      ).length,
      1
    );
    const quiet: string[] = [];
    await insertInvocationRows(
      stubTransaction(),
      "iss7261-session",
      [{ ...baseInvocationCandidate(), ...NO_INVOCATION_TELEMETRY }],
      (message) => quiet.push(message)
    );
    assert.equal(
      quiet.filter((message) => message.includes("withheld measured telemetry"))
        .length,
      0
    );
  });
});

const CACHE_WRITE_ONLY_TOKENS = 1_000_000;
const ONE_HOUR_OVER_FIVE_MINUTE_RATIO = 1.6;

function cacheWriteOnlySession(cacheWriteTtl?: {
  fiveM: number;
  oneH: number;
}) {
  return makeSession({
    sessionId: "iss7261-ttl-session",
    subagents: [
      { id: EXPLORER, name: "Explore", type: "Explore", startedAt: AT },
    ],
    tokenSeries: [
      {
        timestamp: AT,
        model: "claude-sonnet-4-5",
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: CACHE_WRITE_ONLY_TOKENS,
        subagentId: EXPLORER,
        ...(cacheWriteTtl ? { cacheWriteTtl } : {}),
      },
    ],
  });
}

function cacheWriteOnlyCost(cacheWriteTtl?: {
  fiveM: number;
  oneH: number;
}): number | null {
  const candidate = deriveAgentComponentInvocationCandidates(
    cacheWriteOnlySession(cacheWriteTtl),
    MAIN_AGENT,
    NOW
  ).find(
    (row) =>
      row.componentKind === AgentComponentInvocationKind.Subagent &&
      row.componentKey === "Explore"
  );
  return candidate?.estimatedCost ?? null;
}

describe("one-hour cache writes are priced at the one-hour rate (ISS-7261)", () => {
  test("an all-one-hour bucket costs 1.6x the same bucket priced at five minutes", () => {
    const fiveMinute = cacheWriteOnlyCost();
    const oneHour = cacheWriteOnlyCost({
      fiveM: 0,
      oneH: CACHE_WRITE_ONLY_TOKENS,
    });

    assert.equal(typeof fiveMinute, "number");
    assert.equal(typeof oneHour, "number");
    assert.ok(
      (oneHour ?? 0) > (fiveMinute ?? 0),
      `one-hour writes must cost more than five-minute writes (${oneHour} vs ${fiveMinute})`
    );
    const expected = (fiveMinute ?? 0) * ONE_HOUR_OVER_FIVE_MINUTE_RATIO;
    assert.ok(
      Math.abs((oneHour ?? 0) - expected) < 1e-9,
      `expected ${expected}, got ${oneHour}`
    );
  });

  test("a reported all-five-minute split prices identically to no split at all", () => {
    assert.equal(
      cacheWriteOnlyCost({ fiveM: CACHE_WRITE_ONLY_TOKENS, oneH: 0 }),
      cacheWriteOnlyCost()
    );
  });
});

function baseInvocationCandidate(): AgentComponentInvocationCandidate {
  return {
    externalInvocationId: "subagent:iss7261",
    footprintTokens: null,
    externalSourceId: null,
    childSessionId: null,
    agentId: null,
    parentAgentId: null,
    componentKind: AgentComponentInvocationKind.Subagent,
    componentKey: "review-soul",
    rawName: "review-soul",
    normalizedName: "review-soul",
    relationship: "direct",
    invokedAt: AT,
    sourceOrder: 0,
    sequence: 0,
    anchorKind: "session",
    anchorValue: "iss7261-session",
    providerToolUseId: null,
    attributionStatus: "unresolved",
    evidenceClass: "none",
    evidencePointer: null,
    definitionHash: null,
    normalizerContractVersion: null,
    definitionContent: null,
    localComponentId: null,
    localComponentVersionId: null,
    gitBranch: null,
    repositoryFullName: null,
    succeeded: null,
    model: null,
    inputTokens: null,
    outputTokens: null,
    cacheReadTokens: null,
    cacheWriteTokens: null,
    estimatedCost: null,
    usageMeasurement: null,
    linesAdded: null,
    linesRemoved: null,
    findingsEmitted: null,
    findingsInvalidated: null,
    findingsDisposition: null,
    attributionSource: null,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function stubTransaction() {
  return {
    agent: { findMany: () => Promise.resolve([]) },
    $executeRawUnsafe: () => Promise.resolve(0),
  } as unknown as Parameters<typeof insertInvocationRows>[0];
}
