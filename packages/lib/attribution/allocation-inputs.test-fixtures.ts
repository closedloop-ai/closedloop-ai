import { AttributionRelationshipKind } from "@repo/api/src/types/attribution-evidence";
import { TokenSourceIdentityAvailability } from "@repo/api/src/types/token-cost-provenance";
import type {
  AllocationEvidence,
  AllocationUsageEvent,
} from "./allocation-inputs";

export const AT = new Date("2026-10-16T12:00:00.000Z");

export function event(
  extra: Partial<AllocationUsageEvent> = {}
): AllocationUsageEvent {
  return {
    externalEventId: "evt-1",
    agentExternalId: null,
    model: "claude-sonnet-4-20250514",
    inputTokens: 100n,
    outputTokens: 50n,
    cacheReadTokens: 0n,
    cacheWriteTokens: 0n,
    sourceIdentity: {
      availability: TokenSourceIdentityAvailability.Available,
      scheme: "claude-message",
      sourceRecordIds: ["msg_01"],
    },
    eventCreatedAt: AT,
    ...extra,
  };
}

export function evidence(
  extra: Partial<AllocationEvidence> = {}
): AllocationEvidence {
  return {
    targetArtifactId: "doc-1",
    relationshipKind: AttributionRelationshipKind.Creation,
    agentId: null,
    invokedAt: AT,
    effectiveAt: null,
    receiptId: null,
    anchors: {},
    ...extra,
  };
}
