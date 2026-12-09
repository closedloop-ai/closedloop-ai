import {
  AGENT_COMPONENT_INVOCATION_MAX_COST,
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationAttributionSource,
  AgentComponentInvocationAttributionStatus,
  AgentComponentInvocationEvidenceClass,
  AgentComponentInvocationKind,
  AgentComponentInvocationRelationship,
  AgentComponentInvocationUsageMeasurement,
} from "@repo/api/src/types/agent-component-invocation";
import { describe, expect, it } from "vitest";
import {
  parseEvidencePointer,
  type StoredInvocationRow,
  storedRowToSyncItem,
} from "../src/main/database/component-invocation-sync-item.js";

describe("storedRowToSyncItem optional row fields", () => {
  it("emits every optional string field and pointer field when present", () => {
    const item = storedRowToSyncItem(
      row({
        child_session_id: "child-1",
        raw_name: "raw-read",
        normalized_name: "read",
        repository_full_name: "acme/repo",
        evidence_pointer: JSON.stringify({
          sourcePath: "/defs/read.md",
          sourceModifiedAt: "2026-09-20T00:00:00.000Z",
        }),
      })
    );
    expect(item.childSessionId).toBe("child-1");
    expect(item.rawName).toBe("raw-read");
    expect(item.normalizedName).toBe("read");
    expect(item.repositoryFullName).toBe("acme/repo");
    expect(item.sourcePath).toBe("/defs/read.md");
    expect(item.sourceModifiedAt).toBe("2026-09-20T00:00:00.000Z");
  });

  it("omits those keys when the columns are null", () => {
    const item = storedRowToSyncItem(row({}));
    for (const key of [
      "childSessionId",
      "rawName",
      "normalizedName",
      "repositoryFullName",
      "sourcePath",
      "sourceModifiedAt",
    ]) {
      expect(Object.hasOwn(item, key)).toBe(false);
    }
  });
});

describe("storedRowToSyncItem repository-commit evidence (ISS-14299)", () => {
  const pointer = JSON.stringify({
    sourcePath: ".claude/skills/review/SKILL.md",
    repositoryFullName: "org/agents",
    repositoryCommit: "a".repeat(40),
  });

  it("emits the definition repository and commit from the pointer", () => {
    const item = storedRowToSyncItem(
      row({
        component_kind: AgentComponentInvocationKind.Skill,
        evidence_class: AgentComponentInvocationEvidenceClass.RepositoryCommit,
        evidence_pointer: pointer,
        repository_full_name: "acme/branch-repo",
      })
    );
    expect(item.repositoryFullName).toBe("org/agents");
    expect(item.repositoryCommit).toBe("a".repeat(40));
    expect(item.sourcePath).toBe(".claude/skills/review/SKILL.md");
  });

  it("ignores pointer repository keys on any other evidence class", () => {
    const item = storedRowToSyncItem(
      row({
        component_kind: AgentComponentInvocationKind.Skill,
        evidence_class: AgentComponentInvocationEvidenceClass.CollectorSnapshot,
        evidence_pointer: pointer,
        repository_full_name: "acme/branch-repo",
      })
    );
    expect(item.repositoryFullName).toBe("acme/branch-repo");
    expect(Object.hasOwn(item, "repositoryCommit")).toBe(false);
  });

  it("falls back to the attribution repository when the pointer lacks a commit", () => {
    const item = storedRowToSyncItem(
      row({
        component_kind: AgentComponentInvocationKind.Skill,
        evidence_class: AgentComponentInvocationEvidenceClass.RepositoryCommit,
        evidence_pointer: JSON.stringify({ repositoryFullName: "org/agents" }),
        repository_full_name: "acme/branch-repo",
      })
    );
    expect(item.repositoryFullName).toBe("acme/branch-repo");
    expect(Object.hasOwn(item, "repositoryCommit")).toBe(false);
  });
});

describe("storedRowToSyncItem line counts", () => {
  it("converts bigint line counts on a line-bearing kind", () => {
    const item = storedRowToSyncItem(
      row({ lines_added: 7n, lines_removed: 2n })
    );
    expect(item.linesAdded).toBe(7);
    expect(item.linesRemoved).toBe(2);
  });

  it("drops both counts when one is not a valid line count", () => {
    const item = storedRowToSyncItem(
      row({ lines_added: -1, lines_removed: 2 })
    );
    expect(Object.hasOwn(item, "linesAdded")).toBe(false);
    expect(Object.hasOwn(item, "linesRemoved")).toBe(false);
  });
});

describe("storedRowToSyncItem attribution source", () => {
  it("emits a known attribution source and drops an unknown one", () => {
    expect(
      storedRowToSyncItem(
        row({
          attribution_source:
            AgentComponentInvocationAttributionSource.HarnessOtel,
        })
      ).attributionSource
    ).toBe(AgentComponentInvocationAttributionSource.HarnessOtel);
    expect(
      Object.hasOwn(
        storedRowToSyncItem(row({ attribution_source: "mystery" })),
        "attributionSource"
      )
    ).toBe(false);
  });
});

describe("storedRowToSyncItem subagent usage", () => {
  it("drops all usage when a stored measurement is not a known value", () => {
    const item = storedRowToSyncItem(
      row({
        component_kind: AgentComponentInvocationKind.Subagent,
        model: "claude-x",
        input_tokens: 10n,
        usage_measurement: "guessed",
      })
    );
    expect(Object.hasOwn(item, "model")).toBe(false);
    expect(Object.hasOwn(item, "inputTokens")).toBe(false);
    expect(Object.hasOwn(item, "usageMeasurement")).toBe(false);
  });

  it("keeps usage with no measurement when the column is null", () => {
    const item = storedRowToSyncItem(
      row({
        component_kind: AgentComponentInvocationKind.Subagent,
        input_tokens: 10n,
        usage_measurement: null,
      })
    );
    expect(item.inputTokens).toBe(10);
    expect(Object.hasOwn(item, "usageMeasurement")).toBe(false);
  });

  it("drops a cost above the wire maximum but keeps the token counts", () => {
    const item = storedRowToSyncItem(
      row({
        component_kind: AgentComponentInvocationKind.Subagent,
        output_tokens: 3n,
        estimated_cost: AGENT_COMPONENT_INVOCATION_MAX_COST * 10,
        usage_measurement: AgentComponentInvocationUsageMeasurement.Measured,
      })
    );
    expect(item.outputTokens).toBe(3);
    expect(Object.hasOwn(item, "estimatedCost")).toBe(false);
    expect(item.usageMeasurement).toBe(
      AgentComponentInvocationUsageMeasurement.Measured
    );
  });
});

describe("storedRowToSyncItem succeeded", () => {
  it("maps integer 1 and 0 to booleans and drops other numbers", () => {
    expect(storedRowToSyncItem(row({ succeeded: 1 })).succeeded).toBe(true);
    expect(storedRowToSyncItem(row({ succeeded: 0 })).succeeded).toBe(false);
    expect(
      Object.hasOwn(storedRowToSyncItem(row({ succeeded: 2 })), "succeeded")
    ).toBe(false);
  });
});

describe("storedRowToSyncItem anchors", () => {
  it("carries the provider tool use id on an event anchor", () => {
    const item = storedRowToSyncItem(row({ provider_tool_use_id: "toolu_1" }));
    expect(item.anchor).toEqual({
      kind: AgentComponentInvocationAnchorKind.Event,
      eventId: "event-1",
      providerToolUseId: "toolu_1",
    });
    expect(item.providerInvocationId).toBe("toolu_1");
  });

  it("falls back to the raw value with ordinal 0 for a non-JSON timestamp anchor", () => {
    const item = storedRowToSyncItem(
      row({
        anchor_kind: AgentComponentInvocationAnchorKind.Timestamp,
        anchor_value: "not-json",
      })
    );
    expect(item.anchor).toEqual({
      kind: AgentComponentInvocationAnchorKind.Timestamp,
      timestamp: "not-json",
      ordinal: 0,
    });
  });
});

describe("storedRowToSyncItem footprint", () => {
  it("drops the footprint when the measurement is unknown", () => {
    const item = storedRowToSyncItem(
      row({ footprint_tokens: 40n, usage_measurement: "guessed" })
    );
    expect(Object.hasOwn(item, "footprintTokens")).toBe(false);
  });

  it("emits the footprint with a known measurement", () => {
    const item = storedRowToSyncItem(
      row({
        footprint_tokens: 40n,
        usage_measurement: AgentComponentInvocationUsageMeasurement.Estimated,
      })
    );
    expect(item.footprintTokens).toBe(40);
    expect(item.usageMeasurement).toBe(
      AgentComponentInvocationUsageMeasurement.Estimated
    );
  });
});

describe("parseEvidencePointer", () => {
  it("returns null for malformed JSON and for a JSON scalar", () => {
    expect(parseEvidencePointer("{not json")).toBeNull();
    expect(parseEvidencePointer("42")).toBeNull();
  });

  it("returns an object pointer unchanged", () => {
    const pointer = { sourcePath: "/x" };
    expect(parseEvidencePointer(pointer)).toBe(pointer);
  });
});

function row(overrides: Partial<StoredInvocationRow>): StoredInvocationRow {
  return {
    succeeded: null,
    attribution_source: null,
    session_id: "session-1",
    external_invocation_id: "invocation-1",
    external_source_id: null,
    child_session_id: null,
    agent_id: null,
    parent_agent_id: null,
    component_kind: AgentComponentInvocationKind.Tool,
    component_key: "Read",
    raw_name: null,
    normalized_name: null,
    relationship: AgentComponentInvocationRelationship.Direct,
    invoked_at: "2026-09-21T16:00:00.000Z",
    sequence: 0,
    anchor_kind: AgentComponentInvocationAnchorKind.Event,
    anchor_value: "event-1",
    provider_tool_use_id: null,
    attribution_status: AgentComponentInvocationAttributionStatus.Unresolved,
    evidence_class: AgentComponentInvocationEvidenceClass.None,
    evidence_pointer: null,
    definition_hash: null,
    normalizer_contract_version: null,
    definition_content: null,
    git_branch: null,
    repository_full_name: null,
    model: null,
    input_tokens: null,
    output_tokens: null,
    cache_read_tokens: null,
    cache_write_tokens: null,
    estimated_cost: null,
    footprint_tokens: null,
    usage_measurement: null,
    lines_added: null,
    lines_removed: null,
    findings_emitted: null,
    findings_invalidated: null,
    findings_disposition: null,
    ...overrides,
  };
}
