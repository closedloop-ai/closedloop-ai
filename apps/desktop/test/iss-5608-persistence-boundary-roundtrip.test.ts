import assert from "node:assert/strict";
import { AgentComponentFindingsDisposition } from "@repo/api/src/types/agent-component-findings-disposition";
import {
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationAttributionStatus,
  AgentComponentInvocationEvidenceClass,
  AgentComponentInvocationKind,
  AgentComponentInvocationRelationship,
  AgentComponentInvocationUsageMeasurement,
} from "@repo/api/src/types/agent-component-invocation";
import { agentComponentInvocationSyncItemSchema } from "@repo/api/src/types/agent-component-invocation-schema";
import {
  TokenCostCompleteness,
  TokenCostCompletenessReason,
} from "@repo/api/src/types/token-cost-provenance";
import { describe, test } from "vitest";
import type { EvidencePointer } from "../src/main/database/component-invocation-row-writer.js";
import {
  type StoredInvocationRow,
  storedRowToSyncItem,
} from "../src/main/database/component-invocation-sync-item.js";
import {
  isLocallyDerivedStoredTokenCostSummary,
  parseStoredTokenCostSummary,
  StoredTokenCostSummaryOrigin,
} from "../src/main/database/token-event-contract.js";

describe("ISS-5608: stored invocation row -> cloud .strict() ingest boundary", () => {
  test("a maximal projected item is ACCEPTED by the cloud item schema", () => {
    const item = storedRowToSyncItem(maximalSubagentRow());

    const result = agentComponentInvocationSyncItemSchema.safeParse(item);

    assert.deepEqual(
      result.success ? [] : result.error.issues.map((issue) => issue.message),
      []
    );
  });

  test("a projected item survives JSON transport unchanged", () => {
    const item = storedRowToSyncItem(maximalSubagentRow());

    assert.deepEqual(JSON.parse(JSON.stringify(item)), item);
  });

  test("a maximal repository-commit item is ACCEPTED by the cloud item schema", () => {
    const item = storedRowToSyncItem({
      ...maximalSubagentRow(),
      evidence_class: AgentComponentInvocationEvidenceClass.RepositoryCommit,
    });

    assert.equal(item.repositoryFullName, "acme/agents");
    assert.equal(item.repositoryCommit, "b".repeat(40));
    const result = agentComponentInvocationSyncItemSchema.safeParse(item);
    assert.deepEqual(
      result.success ? [] : result.error.issues.map((issue) => issue.message),
      []
    );
  });

  test("absent optionals stay OMITTED rather than serializing as null", () => {
    const item = storedRowToSyncItem(minimalToolRow());

    const nulled = Object.entries(item)
      .filter(([, value]) => value === null)
      .map(([key]) => key);
    assert.deepEqual(nulled, ["invokedAt"]);
    assert.equal(
      agentComponentInvocationSyncItemSchema.safeParse(item).success,
      true
    );
  });
});

describe("ISS-5608: stored local token cost envelope, untaught key", () => {
  const summary = {
    completeness: TokenCostCompleteness.Unavailable,
    reason: TokenCostCompletenessReason.LegacyRecord,
  } as const;

  const pricedSummary = {
    completeness: TokenCostCompleteness.Complete,
    subtotalUsd: 0.047_536_25,
  } as const;

  test("a valid envelope yields the summary it carries", () => {
    const stored = JSON.stringify({
      origin: StoredTokenCostSummaryOrigin.Local,
      summary,
    });

    assert.deepEqual(parseStoredTokenCostSummary(stored), summary);
    assert.equal(isLocallyDerivedStoredTokenCostSummary(stored), true);
  });

  test("an envelope key from a newer build still yields the cost it carries", () => {
    const stored = JSON.stringify({
      origin: StoredTokenCostSummaryOrigin.Local,
      summary: pricedSummary,
      pricingContractVersion: 2,
    });

    assert.deepEqual(parseStoredTokenCostSummary(stored), pricedSummary);
    assert.equal(isLocallyDerivedStoredTokenCostSummary(stored), true);
  });

  test("the same unknown key INSIDE the summary is still rejected", () => {
    const stored = JSON.stringify({
      origin: StoredTokenCostSummaryOrigin.Local,
      summary: {
        ...pricedSummary,
        pricingModelRevision: "2026-09-cache-tiers",
      },
    });

    assert.deepEqual(parseStoredTokenCostSummary(stored), {
      completeness: TokenCostCompleteness.Unavailable,
      reason: TokenCostCompletenessReason.Unknown,
    });
    assert.equal(isLocallyDerivedStoredTokenCostSummary(stored), false);
  });
});

function maximalSubagentRow(): StoredInvocationRow {
  return {
    session_id: "session-max",
    external_invocation_id: "invocation-max",
    external_source_id: "source-max",
    child_session_id: "child-session-max",
    agent_id: "agent-max",
    parent_agent_id: "parent-agent-max",
    component_kind: AgentComponentInvocationKind.Subagent,
    component_key: "reviewer",
    raw_name: "Reviewer",
    normalized_name: "reviewer",
    relationship: AgentComponentInvocationRelationship.Direct,
    invoked_at: "2026-08-23T16:00:00.000Z",
    sequence: 4,
    anchor_kind: AgentComponentInvocationAnchorKind.Agent,
    anchor_value: "agent-max",
    provider_tool_use_id: "toolu_max",
    attribution_status: AgentComponentInvocationAttributionStatus.Matched,
    evidence_class: AgentComponentInvocationEvidenceClass.TranscriptSnapshot,
    evidence_pointer: JSON.stringify({
      definitionFormat: "markdown",
      sourcePath: ".claude/agents/reviewer.md",
      sourceModifiedAt: "2026-08-20T09:00:00.000Z",
      capturedAt: "2026-08-23T15:59:00.000Z",
      externalAgentId: "external-agent-max",
      transcriptFileId: "transcript-max",
      parentExternalInvocationId: "invocation-parent",
      embeddedBodyHash: "b".repeat(64),
      repositoryFullName: "acme/agents",
      repositoryCommit: "b".repeat(40),
    } satisfies Required<EvidencePointer>),
    definition_hash: "a".repeat(64),
    normalizer_contract_version: 3,
    definition_content: "# Reviewer\n",
    git_branch: "feature/max",
    repository_full_name: "acme/web",
    model: "claude-opus-5",
    input_tokens: 12_345n,
    output_tokens: 678n,
    cache_read_tokens: 90_123n,
    cache_write_tokens: 45n,
    estimated_cost: 1.234_567,
    footprint_tokens: 4096n,
    usage_measurement: AgentComponentInvocationUsageMeasurement.Measured,
    lines_added: null,
    lines_removed: null,
    succeeded: null,
    findings_emitted: 10n,
    findings_invalidated: 3n,
    findings_disposition: AgentComponentFindingsDisposition.CarriedForward,
    attribution_source: null,
  };
}

function minimalToolRow(): StoredInvocationRow {
  return {
    ...maximalSubagentRow(),
    external_source_id: null,
    child_session_id: null,
    agent_id: null,
    parent_agent_id: null,
    component_kind: AgentComponentInvocationKind.Tool,
    component_key: "Read",
    raw_name: null,
    normalized_name: null,
    invoked_at: null,
    anchor_kind: AgentComponentInvocationAnchorKind.Session,
    anchor_value: "session-max",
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
    attribution_source: null,
  };
}
