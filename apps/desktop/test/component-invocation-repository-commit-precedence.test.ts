import assert from "node:assert/strict";
import { AgentComponentInvocationEvidenceClass } from "@repo/api/src/types/agent-component-invocation";
import { describe, test } from "vitest";
import {
  type PriorInvocationEvidenceRow,
  preserveStrongerEvidence,
} from "../src/main/database/component-invocation-identity-restore.js";
import type {
  AgentComponentInvocationCandidate,
  EvidencePointer,
} from "../src/main/database/component-invocation-row-writer.js";

const SNAPSHOT_POINTER: EvidencePointer = {
  definitionFormat: "md",
  sourcePath: "home/.claude/skills/review/SKILL.md",
};
const REPOSITORY_POINTER: EvidencePointer = {
  definitionFormat: "md",
  sourcePath: ".claude/skills/review/SKILL.md",
  repositoryFullName: "org/agents",
  repositoryCommit: "a".repeat(40),
};

function priorRow(
  overrides: Partial<PriorInvocationEvidenceRow>
): PriorInvocationEvidenceRow {
  return {
    external_invocation_id: "inv-1",
    external_source_id: null,
    child_session_id: null,
    component_kind: "skill",
    component_key: "review",
    relationship: "direct",
    anchor_kind: "session",
    anchor_value: "{}",
    provider_tool_use_id: null,
    attribution_status: "matched",
    evidence_class: AgentComponentInvocationEvidenceClass.CollectorSnapshot,
    evidence_pointer: null,
    definition_hash: "hash-1",
    normalizer_contract_version: 1,
    definition_content: "# review",
    local_component_version_id: null,
    created_at: "2026-09-01T00:00:00.000Z",
    model: null,
    input_tokens: null,
    output_tokens: null,
    cache_read_tokens: null,
    cache_write_tokens: null,
    estimated_cost: null,
    usage_measurement: null,
    ...overrides,
  } as PriorInvocationEvidenceRow;
}

function candidate(
  evidenceClass: AgentComponentInvocationCandidate["evidenceClass"],
  evidencePointer: EvidencePointer
): AgentComponentInvocationCandidate {
  return {
    externalInvocationId: "inv-1",
    evidenceClass,
    evidencePointer,
    attributionStatus: "matched",
    definitionHash: "hash-1",
    normalizerContractVersion: 1,
    definitionContent: "# review",
    localComponentVersionId: null,
    usageMeasurement: null,
    attributionSource: null,
    createdAt: "",
  } as unknown as AgentComponentInvocationCandidate;
}

describe("repositoryCommit evidence precedence", () => {
  test("a proven commit upgrades a prior collector snapshot", () => {
    const next = candidate(
      AgentComponentInvocationEvidenceClass.RepositoryCommit,
      REPOSITORY_POINTER
    );

    preserveStrongerEvidence(
      next,
      priorRow({ evidence_pointer: JSON.stringify(SNAPSHOT_POINTER) })
    );

    assert.equal(
      next.evidenceClass,
      AgentComponentInvocationEvidenceClass.RepositoryCommit
    );
    assert.equal(
      next.evidencePointer?.sourcePath,
      REPOSITORY_POINTER.sourcePath
    );
    assert.equal(
      next.evidencePointer?.repositoryCommit,
      REPOSITORY_POINTER.repositoryCommit
    );
  });

  test("a later snapshot whose git probe failed keeps the proven commit", () => {
    const next = candidate(
      AgentComponentInvocationEvidenceClass.CollectorSnapshot,
      SNAPSHOT_POINTER
    );

    preserveStrongerEvidence(
      next,
      priorRow({
        evidence_class: AgentComponentInvocationEvidenceClass.RepositoryCommit,
        evidence_pointer: JSON.stringify(REPOSITORY_POINTER),
      })
    );

    assert.equal(
      next.evidenceClass,
      AgentComponentInvocationEvidenceClass.RepositoryCommit
    );
    assert.deepEqual(next.evidencePointer, REPOSITORY_POINTER);
  });
});
