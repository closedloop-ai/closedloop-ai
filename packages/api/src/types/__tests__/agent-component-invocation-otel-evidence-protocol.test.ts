import { describe, expect, it } from "vitest";
import {
  AGENT_COMPONENT_INVOCATION_SYNC_MEASUREMENT_PROTOCOL_VERSION,
  AGENT_COMPONENT_INVOCATION_SYNC_OTEL_EVIDENCE_PROTOCOL_VERSION,
  AGENT_COMPONENT_INVOCATION_SYNC_SUPPORTED_PROTOCOL_VERSIONS,
  AgentComponentInvocationAttributionSource,
  AgentComponentInvocationEvidenceClass,
  agentComponentInvocationSyncProtocolVersionForItems,
  isSupportedAgentComponentInvocationSyncProtocolVersion,
} from "../agent-component-invocation.ts";

describe("ISS-10720 OTel attribution protocol version", () => {
  it("is version seven, because v4, v5 and v6 are spent", () => {
    expect(AGENT_COMPONENT_INVOCATION_SYNC_OTEL_EVIDENCE_PROTOCOL_VERSION).toBe(
      7
    );
    expect(isSupportedAgentComponentInvocationSyncProtocolVersion(7)).toBe(
      true
    );
  });

  it("lists exactly [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] after the merge, as LITERALS", () => {
    expect([
      ...AGENT_COMPONENT_INVOCATION_SYNC_SUPPORTED_PROTOCOL_VERSIONS,
    ]).toStrictEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it("keeps the supported list ascending and duplicate-free", () => {
    const versions = [
      ...AGENT_COMPONENT_INVOCATION_SYNC_SUPPORTED_PROTOCOL_VERSIONS,
    ];
    expect(versions).toContain(
      AGENT_COMPONENT_INVOCATION_SYNC_OTEL_EVIDENCE_PROTOCOL_VERSION
    );
    expect(versions).toEqual([...versions].sort((left, right) => left - right));
    expect(new Set(versions).size).toBe(versions.length);
  });

  it("requires the OTel version for an item carrying the OTel evidence class", () => {
    expect(
      agentComponentInvocationSyncProtocolVersionForItems([
        {
          evidenceClass: AgentComponentInvocationEvidenceClass.OtelCounter,
        },
      ])
    ).toBe(AGENT_COMPONENT_INVOCATION_SYNC_OTEL_EVIDENCE_PROTOCOL_VERSION);
  });

  it("requires the OTel version for an item carrying the attribution source", () => {
    expect(
      agentComponentInvocationSyncProtocolVersionForItems([
        {
          evidenceClass:
            AgentComponentInvocationEvidenceClass.CollectorSnapshot,
          attributionSource:
            AgentComponentInvocationAttributionSource.HarnessOtel,
        },
      ])
    ).toBe(AGENT_COMPONENT_INVOCATION_SYNC_OTEL_EVIDENCE_PROTOCOL_VERSION);
  });

  it("leaves a part of transcript-evidenced items on the version it already declared", () => {
    expect(
      agentComponentInvocationSyncProtocolVersionForItems([
        {
          evidenceClass:
            AgentComponentInvocationEvidenceClass.TranscriptSnapshot,
        },
      ])
    ).toBe(1);
    expect(
      agentComponentInvocationSyncProtocolVersionForItems([
        {
          evidenceClass:
            AgentComponentInvocationEvidenceClass.TranscriptSnapshot,
          usageMeasurement: "measured",
        },
      ])
    ).toBe(AGENT_COMPONENT_INVOCATION_SYNC_MEASUREMENT_PROTOCOL_VERSION);
  });
});
