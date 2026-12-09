import assert from "node:assert/strict";
import {
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationAttributionStatus,
  AgentComponentInvocationEvidenceClass,
  AgentComponentInvocationKind,
  AgentComponentInvocationRelationship,
} from "@repo/api/src/types/agent-component-invocation";
import { agentComponentInvocationSyncItemSchema } from "@repo/api/src/types/agent-component-invocation-schema";
import { PR_INT_MAX } from "@repo/api/src/types/session-artifact-link";
import { describe, it } from "vitest";
import {
  type StoredInvocationRow,
  storedRowToSyncItem,
} from "../src/main/database/component-invocation-sync-item.js";

const NOT_A_VERSION = [
  ["corrupt text", "n/a"],
  ["blank", ""],
  ["whitespace", "   "],
  ["zero", 0],
  ["negative", -1],
  ["fractional", 1.5],
  ["not a number", Number.NaN],
  ["overflowed", Number.POSITIVE_INFINITY],
  ["an int4 overflow", PR_INT_MAX + 1],
  ["an int4 overflow as TEXT", String(PR_INT_MAX + 1)],
] as const;

describe("ISS-7580 sync item normalizer contract version", () => {
  it("emits a real version unchanged", () => {
    const item = storedRowToSyncItem(storedRow(4));

    assert.equal(item.normalizerContractVersion, 4);
    assert.deepEqual(parseIssues(item), []);
  });

  it("omits the key for a NULL cell, the shape absence has always had", () => {
    const item = storedRowToSyncItem(storedRow(null));

    assert.equal("normalizerContractVersion" in item, false);
    assert.deepEqual(parseIssues(item), []);
  });

  for (const [label, cell] of NOT_A_VERSION) {
    it(`omits the key for a ${label} cell instead of failing the part`, () => {
      const item = storedRowToSyncItem(storedRow(cell));

      assert.equal(
        "normalizerContractVersion" in item,
        false,
        `a ${label} cell must not reach the wire as a version`
      );
      assert.deepEqual(parseIssues(item), []);
    });
  }

  it("still rejects a MATCHED row with an unreadable version, by the honest rule", () => {
    const item = storedRowToSyncItem({
      ...storedRow("n/a"),
      attribution_status: AgentComponentInvocationAttributionStatus.Matched,
      definition_hash: "a".repeat(64),
    });

    assert.deepEqual(parseIssues(item), ["matched_invocation_missing_version"]);
  });
});

function parseIssues(item: unknown): string[] {
  const parsed = agentComponentInvocationSyncItemSchema.safeParse(item);
  return parsed.success
    ? []
    : parsed.error.issues.map((issue) => issue.message);
}

function storedRow(
  normalizerContractVersion: number | string | null
): StoredInvocationRow {
  return {
    session_id: "session-contract-version",
    external_invocation_id: "inv-1",
    external_source_id: null,
    child_session_id: null,
    agent_id: null,
    parent_agent_id: null,
    component_kind: AgentComponentInvocationKind.Skill,
    component_key: "contract-version-check",
    raw_name: null,
    normalized_name: null,
    relationship: AgentComponentInvocationRelationship.Direct,
    invoked_at: null,
    sequence: 0,
    anchor_kind: AgentComponentInvocationAnchorKind.Session,
    anchor_value: "session-contract-version",
    provider_tool_use_id: null,
    attribution_status: AgentComponentInvocationAttributionStatus.Unmatched,
    evidence_class: AgentComponentInvocationEvidenceClass.None,
    evidence_pointer: null,
    definition_hash: null,
    normalizer_contract_version: normalizerContractVersion as number | null,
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
    succeeded: null,
    findings_emitted: null,
    findings_invalidated: null,
    findings_disposition: null,
    attribution_source: null,
  };
}
