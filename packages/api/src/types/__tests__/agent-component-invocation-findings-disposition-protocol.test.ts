import { describe, expect, it, test } from "vitest";
import { AgentComponentFindingsDisposition } from "../agent-component-findings-disposition.ts";
import {
  AGENT_COMPONENT_INVOCATION_SYNC_FINDINGS_DISPOSITION_PROTOCOL_VERSION,
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationAttributionSource,
  AgentComponentInvocationAttributionStatus,
  AgentComponentInvocationEvidenceClass,
  AgentComponentInvocationKind,
  AgentComponentInvocationRelationship,
  type AgentComponentInvocationSyncItem,
  agentComponentInvocationSyncProtocolVersionForItems,
  isSupportedAgentComponentInvocationSyncProtocolVersion,
} from "../agent-component-invocation.ts";
import { agentComponentInvocationSyncItemSchema } from "../agent-component-invocation-schema.ts";

function baseItem(): AgentComponentInvocationSyncItem {
  return {
    externalInvocationId: "invocation-1",
    sourceSessionId: "session-1",
    kind: AgentComponentInvocationKind.Subagent,
    componentKey: "code-review:code-review-worker",
    relationship: AgentComponentInvocationRelationship.Direct,
    invokedAt: "2026-09-27T16:00:00.000Z",
    sequence: 0,
    anchor: {
      kind: AgentComponentInvocationAnchorKind.Event,
      eventId: "event-1",
    },
    status: AgentComponentInvocationAttributionStatus.Unresolved,
    evidenceClass: AgentComponentInvocationEvidenceClass.None,
  };
}

describe("ISS-11325 findings-disposition protocol version", () => {
  it("is version eight, because seven is spent, and this build accepts it", () => {
    expect(
      AGENT_COMPONENT_INVOCATION_SYNC_FINDINGS_DISPOSITION_PROTOCOL_VERSION
    ).toBe(8);
    expect(isSupportedAgentComponentInvocationSyncProtocolVersion(8)).toBe(
      true
    );
  });

  it("lifts a part carrying the disposition to v8, and outranks the v7 arm", () => {
    expect(
      agentComponentInvocationSyncProtocolVersionForItems([
        {
          ...baseItem(),
          findingsDisposition:
            AgentComponentFindingsDisposition.WithheldByteGated,
        },
      ])
    ).toBe(8);

    expect(
      agentComponentInvocationSyncProtocolVersionForItems([
        {
          ...baseItem(),
          attributionSource:
            AgentComponentInvocationAttributionSource.HarnessOtel,
          findingsDisposition: AgentComponentFindingsDisposition.CarriedForward,
          findingsEmitted: 3,
          findingsInvalidated: 1,
        },
      ])
    ).toBe(8);
  });

  it("does not lift a part that carries no disposition", () => {
    expect(
      agentComponentInvocationSyncProtocolVersionForItems([baseItem()])
    ).toBe(1);
    expect(
      agentComponentInvocationSyncProtocolVersionForItems([
        { ...baseItem(), findingsEmitted: 3, findingsInvalidated: 1 },
      ])
    ).toBe(5);
  });
});

describe("ISS-11325 boundary: a disposition its own funnel contradicts", () => {
  test("a withheld member beside real counts is rejected, not silently dropped", () => {
    const parsed = agentComponentInvocationSyncItemSchema.safeParse({
      ...baseItem(),
      findingsEmitted: 3,
      findingsInvalidated: 1,
      findingsDisposition: AgentComponentFindingsDisposition.WithheldByteGated,
    });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.message)).toContain(
      "findings_disposition_contradicts_funnel"
    );
  });

  test("a measured member with no counts is rejected", () => {
    const parsed = agentComponentInvocationSyncItemSchema.safeParse({
      ...baseItem(),
      findingsDisposition: AgentComponentFindingsDisposition.MeasuredThisRun,
    });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((issue) => issue.message)).toContain(
      "findings_disposition_contradicts_funnel"
    );
  });
});
