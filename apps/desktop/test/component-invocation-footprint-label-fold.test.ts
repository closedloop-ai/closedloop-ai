import assert from "node:assert/strict";
import {
  AgentComponentInvocationKind,
  AgentComponentInvocationUsageMeasurement,
} from "@repo/api/src/types/agent-component-invocation";
import { describe, it } from "vitest";
import { storedResultPayloadFootprint } from "../src/main/database/component-invocation-footprint-sources.js";
import { preserveMeasuredTelemetry } from "../src/main/database/component-invocation-prior-measurements.js";
import { invocationFootprintColumns } from "../src/main/database/component-invocation-row-writer.js";
import { applyStoredSpawnClaimKeys } from "../src/main/database/component-invocation-stored-candidates.js";
import { importToolEventData } from "../src/main/database/import-metadata-builders.js";
import { DELEGATION_TOOL_NAMES } from "../src/main/database/subagent-dedup.js";

const ESTIMATED_FOOTPRINT = {
  footprintTokens: 512,
  usageMeasurement: AgentComponentInvocationUsageMeasurement.Estimated,
} as const;

describe("ISS-10736 footprint / usage-measurement label fold", () => {
  it("labels a lone footprint with its own derivation", () => {
    assert.deepEqual(
      invocationFootprintColumns({
        footprint: ESTIMATED_FOOTPRINT,
        telemetry: { usageMeasurement: null },
      }),
      {
        footprintTokens: 512,
        usageMeasurement: AgentComponentInvocationUsageMeasurement.Estimated,
      }
    );
  });

  it("withholds a derived footprint rather than wearing a measured label", () => {
    assert.deepEqual(
      invocationFootprintColumns({
        footprint: ESTIMATED_FOOTPRINT,
        telemetry: {
          usageMeasurement: AgentComponentInvocationUsageMeasurement.Measured,
        },
      }),
      {
        footprintTokens: null,
        usageMeasurement: AgentComponentInvocationUsageMeasurement.Measured,
        footprintRefusedUnlabelled: true,
      }
    );
  });

  it("leaves a measured row's label alone when no footprint was resolved", () => {
    assert.deepEqual(
      invocationFootprintColumns({
        footprint: undefined,
        telemetry: {
          usageMeasurement: AgentComponentInvocationUsageMeasurement.Measured,
        },
      }),
      {
        footprintTokens: null,
        usageMeasurement: AgentComponentInvocationUsageMeasurement.Measured,
      }
    );
  });

  it("writes no label on a row with no telemetry at all", () => {
    assert.deepEqual(
      invocationFootprintColumns({
        footprint: undefined,
        telemetry: { usageMeasurement: null },
      }),
      { footprintTokens: null, usageMeasurement: null }
    );
  });

  it("keeps the footprint when both derivations agree", () => {
    assert.deepEqual(
      invocationFootprintColumns({
        footprint: ESTIMATED_FOOTPRINT,
        telemetry: {
          usageMeasurement: AgentComponentInvocationUsageMeasurement.Estimated,
        },
      }),
      {
        footprintTokens: 512,
        usageMeasurement: AgentComponentInvocationUsageMeasurement.Estimated,
      }
    );
  });

  it("marks a withheld footprint so the NULL is not read as never-computed", () => {
    assert.equal(
      invocationFootprintColumns({
        footprint: ESTIMATED_FOOTPRINT,
        telemetry: {
          usageMeasurement: AgentComponentInvocationUsageMeasurement.Measured,
        },
      }).footprintRefusedUnlabelled,
      true
    );
    assert.equal(
      invocationFootprintColumns({
        footprint: ESTIMATED_FOOTPRINT,
        telemetry: { usageMeasurement: null },
      }).footprintRefusedUnlabelled,
      undefined
    );
  });
});

describe("ISS-10736 stored-rebuild footprint is gated on the declared source", () => {
  const STORED = { toolFootprintTokens: 4096 };

  it("carries the stored count for every result-payload kind", () => {
    for (const kind of [
      AgentComponentInvocationKind.Tool,
      AgentComponentInvocationKind.Mcp,
      AgentComponentInvocationKind.Orchestration,
    ]) {
      assert.deepEqual(
        storedResultPayloadFootprint(kind, STORED),
        {
          footprint: {
            footprintTokens: 4096,
            usageMeasurement:
              AgentComponentInvocationUsageMeasurement.Estimated,
          },
        },
        kind
      );
    }
  });

  it("refuses the result-payload count for every other kind", () => {
    for (const kind of [
      AgentComponentInvocationKind.Skill,
      AgentComponentInvocationKind.Command,
      AgentComponentInvocationKind.Subagent,
      AgentComponentInvocationKind.Hook,
    ]) {
      assert.deepEqual(storedResultPayloadFootprint(kind, STORED), {}, kind);
    }
  });

  it("carries nothing when the stored row holds no count", () => {
    assert.deepEqual(
      storedResultPayloadFootprint(AgentComponentInvocationKind.Tool, {}),
      {}
    );
    assert.deepEqual(
      storedResultPayloadFootprint(AgentComponentInvocationKind.Tool, null),
      {}
    );
  });

  it("refuses a stored cell that is not a usable count", () => {
    for (const value of ["4096", 1.5, -1, Number.NaN]) {
      assert.deepEqual(
        storedResultPayloadFootprint(AgentComponentInvocationKind.Tool, {
          toolFootprintTokens: value,
        }),
        {}
      );
    }
  });
});

describe("ISS-10736 stored footprint survives the real persistence round trip", () => {
  it("reads back the count the import writer actually persisted", () => {
    const persisted = importToolEventData({
      name: "Read",
      normalizedName: "Read",
      kind: "builtin",
      timestamp: "2026-09-23T12:00:00.000Z",
      output: "short prefix",
      outputFootprintTokens: 4096,
    });

    assert.ok(persisted, "the writer must persist a payload");
    const data = JSON.parse(persisted) as Record<string, unknown>;
    assert.deepEqual(
      storedResultPayloadFootprint(AgentComponentInvocationKind.Tool, data),
      {
        footprint: {
          footprintTokens: 4096,
          usageMeasurement: AgentComponentInvocationUsageMeasurement.Estimated,
        },
      }
    );
  });

  it("survives the row-size cap that drops the heavy detail keys", () => {
    const persisted = importToolEventData({
      name: "Read",
      normalizedName: "Read",
      kind: "builtin",
      timestamp: "2026-09-23T12:00:00.000Z",
      output: "x".repeat(200_000),
      outputFootprintTokens: 50_000,
    });

    assert.ok(persisted);
    const data = JSON.parse(persisted) as Record<string, unknown>;
    assert.equal(
      Object.hasOwn(data, "tool_response"),
      false,
      "the oversized detail must have been dropped for this case to mean anything"
    );
    assert.deepEqual(
      storedResultPayloadFootprint(AgentComponentInvocationKind.Tool, data),
      {
        footprint: {
          footprintTokens: 50_000,
          usageMeasurement: AgentComponentInvocationUsageMeasurement.Estimated,
        },
      }
    );
  });

  it("reads back nothing when the writer saw no result to count", () => {
    const persisted = importToolEventData({
      name: "Read",
      normalizedName: "Read",
      kind: "builtin",
      timestamp: "2026-09-23T12:00:00.000Z",
      input: { file_path: "/x" },
    });

    assert.ok(persisted);
    assert.deepEqual(
      storedResultPayloadFootprint(
        AgentComponentInvocationKind.Tool,
        JSON.parse(persisted) as Record<string, unknown>
      ),
      {}
    );
  });
});

describe("ISS-10736 the rebuild lane gives a delegation footprint to its subagent", () => {
  function delegationEvent() {
    return {
      agentId: "agent-7",
      providerToolUseId: "toolu_deleg",
      rawName: "Task",
      footprintTokens: 4096,
      usageMeasurement: AgentComponentInvocationUsageMeasurement.Estimated,
    } as Parameters<typeof applyStoredSpawnClaimKeys>[1][number];
  }

  function subagentRow(
    usageMeasurement: AgentComponentInvocationUsageMeasurement | null = null
  ) {
    return {
      agentId: "agent-7",
      footprintTokens: null,
      usageMeasurement,
    } as Parameters<typeof applyStoredSpawnClaimKeys>[0][number];
  }

  it("moves the count off the delegating event and onto the subagent", () => {
    const event = delegationEvent();
    const subagent = subagentRow();
    applyStoredSpawnClaimKeys([subagent], [event], DELEGATION_TOOL_NAMES);

    assert.equal(subagent.providerToolUseId, "toolu_deleg");
    assert.equal(event.footprintTokens, null);
    assert.equal(subagent.footprintTokens, 4096);
    assert.equal(
      subagent.usageMeasurement,
      AgentComponentInvocationUsageMeasurement.Estimated
    );
  });

  it("releases the count even when no subagent claims it", () => {
    const event = delegationEvent();
    applyStoredSpawnClaimKeys([], [event], DELEGATION_TOOL_NAMES);

    assert.equal(event.footprintTokens, null);
  });

  it("leaves a non-delegating event's own footprint alone", () => {
    const event = {
      ...delegationEvent(),
      rawName: "Read",
    } as Parameters<typeof applyStoredSpawnClaimKeys>[1][number];
    const subagent = subagentRow();
    applyStoredSpawnClaimKeys([subagent], [event], DELEGATION_TOOL_NAMES);

    assert.equal(event.footprintTokens, 4096);
    assert.equal(subagent.footprintTokens, null);
  });

  it("withholds rather than relabels when the subagent row already measured", () => {
    const event = delegationEvent();
    const subagent = subagentRow(
      AgentComponentInvocationUsageMeasurement.Measured
    );
    applyStoredSpawnClaimKeys([subagent], [event], DELEGATION_TOOL_NAMES);

    assert.equal(subagent.footprintTokens, null);
    assert.equal(
      subagent.usageMeasurement,
      AgentComponentInvocationUsageMeasurement.Measured
    );
    assert.equal(subagent.footprintRefusedUnlabelled, true);
  });
});

describe("ISS-10736 a footprint label does not disarm measured-telemetry preservation", () => {
  const priorRow = {
    external_invocation_id: "inv-1",
    external_source_id: null,
    child_session_id: null,
    component_kind: AgentComponentInvocationKind.Skill,
    component_key: "logical-qa",
    relationship: "direct",
    anchor_kind: "timestamp",
    anchor_value: "anchor",
    provider_tool_use_id: null,
    attribution_status: "matched",
    evidence_class: "none",
    evidence_pointer: null,
    definition_hash: null,
    normalizer_contract_version: null,
    definition_content: null,
    local_component_version_id: null,
    model: "claude-opus-5",
    input_tokens: 41n,
    output_tokens: 7n,
    cache_read_tokens: null,
    cache_write_tokens: null,
    estimated_cost: 0.5,
    usage_measurement: AgentComponentInvocationUsageMeasurement.Measured,
    created_at: "2026-09-01T00:00:00.000Z",
    updated_at: "2026-09-01T00:00:00.000Z",
  } as Parameters<typeof preserveMeasuredTelemetry>[1];

  function footprintOnlyCandidate() {
    return {
      model: null,
      inputTokens: null,
      outputTokens: null,
      cacheReadTokens: null,
      cacheWriteTokens: null,
      estimatedCost: null,
      usageMeasurement: AgentComponentInvocationUsageMeasurement.Estimated,
      footprintTokens: 40,
    } as Parameters<typeof preserveMeasuredTelemetry>[0];
  }

  it("carries the prior measurement forward onto a footprint-only candidate", () => {
    const candidate = footprintOnlyCandidate();
    preserveMeasuredTelemetry(candidate, priorRow);

    assert.equal(candidate.model, "claude-opus-5");
    assert.equal(candidate.inputTokens, 41);
    assert.equal(candidate.outputTokens, 7);
    assert.equal(candidate.estimatedCost, 0.5);
    assert.equal(
      candidate.usageMeasurement,
      AgentComponentInvocationUsageMeasurement.Measured
    );
  });

  it("withholds the derived footprint it would otherwise label `measured`", () => {
    const candidate = footprintOnlyCandidate();
    preserveMeasuredTelemetry(candidate, priorRow);

    assert.equal(
      candidate.usageMeasurement,
      AgentComponentInvocationUsageMeasurement.Measured
    );
    assert.equal(candidate.footprintTokens, null);
    assert.equal(candidate.footprintRefusedUnlabelled, true);
  });

  it("keeps the footprint when the prior row states the same derivation", () => {
    const candidate = footprintOnlyCandidate();
    preserveMeasuredTelemetry(candidate, {
      ...priorRow,
      usage_measurement: AgentComponentInvocationUsageMeasurement.Estimated,
    } as Parameters<typeof preserveMeasuredTelemetry>[1]);

    assert.equal(candidate.inputTokens, 41);
    assert.equal(candidate.footprintTokens, 40);
    assert.equal(candidate.footprintRefusedUnlabelled, undefined);
  });

  it("still lets a candidate that DID measure keep its own value", () => {
    const candidate = {
      ...footprintOnlyCandidate(),
      model: "claude-sonnet-4-5",
      inputTokens: 9,
      usageMeasurement: AgentComponentInvocationUsageMeasurement.Measured,
    } as Parameters<typeof preserveMeasuredTelemetry>[0];
    preserveMeasuredTelemetry(candidate, priorRow);

    assert.equal(candidate.model, "claude-sonnet-4-5");
    assert.equal(candidate.inputTokens, 9);
  });

  it("promotes nothing from a prior row that carried only a footprint label", () => {
    const candidate = {
      ...footprintOnlyCandidate(),
      usageMeasurement: null,
      footprintTokens: null,
    } as Parameters<typeof preserveMeasuredTelemetry>[0];
    preserveMeasuredTelemetry(candidate, {
      ...priorRow,
      model: null,
      input_tokens: null,
      output_tokens: null,
      estimated_cost: null,
      usage_measurement: AgentComponentInvocationUsageMeasurement.Estimated,
    } as Parameters<typeof preserveMeasuredTelemetry>[1]);

    assert.equal(candidate.usageMeasurement, null);
    assert.equal(candidate.model, null);
  });
});
