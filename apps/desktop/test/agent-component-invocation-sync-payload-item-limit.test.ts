import {
  AGENT_COMPONENT_INVOCATION_SYNC_MAX_GENERATION_ITEMS,
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationAttributionStatus,
  AgentComponentInvocationEvidenceClass,
  AgentComponentInvocationKind,
  AgentComponentInvocationRelationship,
  type AgentComponentInvocationSyncItem,
} from "@repo/api/src/types/agent-component-invocation";
import { describe, expect, it } from "vitest";
import {
  AgentComponentInvocationSyncPayloadLimitError,
  computeAgentComponentInvocationGenerationId,
  prepareAgentComponentInvocationSyncParts,
} from "../src/main/agent-sync/agent-component-invocation-sync-payload.js";

const ITEM_COUNT_LIMIT_RE = /item-count limit/;
const SHA_256_HEX_RE = /^[0-9a-f]{64}$/;

function invocation(index: number): AgentComponentInvocationSyncItem {
  const id = `invocation-${index}`;
  return {
    externalInvocationId: id,
    sourceSessionId: "session-1",
    kind: AgentComponentInvocationKind.Tool,
    componentKey: "Read",
    relationship: AgentComponentInvocationRelationship.Direct,
    invokedAt: "2026-07-22T16:00:00.000Z",
    sequence: index,
    anchor: { kind: AgentComponentInvocationAnchorKind.Event, eventId: id },
    status: AgentComponentInvocationAttributionStatus.Unresolved,
    evidenceClass: AgentComponentInvocationEvidenceClass.None,
  };
}

function items(count: number): AgentComponentInvocationSyncItem[] {
  return Array.from({ length: count }, (_, index) => invocation(index));
}

describe("invocation generation item-count limit", () => {
  it("rejects a generation one item over the limit as a limit error", () => {
    const over = items(
      AGENT_COMPONENT_INVOCATION_SYNC_MAX_GENERATION_ITEMS + 1
    );

    expect(() =>
      computeAgentComponentInvocationGenerationId("session-1", over)
    ).toThrow(AgentComponentInvocationSyncPayloadLimitError);
    expect(() =>
      prepareAgentComponentInvocationSyncParts({
        externalSessionId: "session-1",
        externalGenerationId: "0".repeat(64),
        sourceUpdatedAt: "2026-07-22T16:00:00.000Z",
        dataRevision: 35,
        sourceSequence: 1,
        items: over,
      })
    ).toThrow(ITEM_COUNT_LIMIT_RE);
  });

  it("accepts a generation exactly at the limit", () => {
    const atLimit = items(AGENT_COMPONENT_INVOCATION_SYNC_MAX_GENERATION_ITEMS);

    expect(
      computeAgentComponentInvocationGenerationId("session-1", atLimit)
    ).toMatch(SHA_256_HEX_RE);
  });
});
