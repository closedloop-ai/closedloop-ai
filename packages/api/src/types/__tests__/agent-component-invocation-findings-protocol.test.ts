import { describe, expect, it } from "vitest";
import {
  AGENT_COMPONENT_INVOCATION_SYNC_FINDINGS_PROTOCOL_VERSION,
  AGENT_COMPONENT_INVOCATION_SYNC_MEASUREMENT_PROTOCOL_VERSION,
  AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION,
  AGENT_COMPONENT_INVOCATION_SYNC_SUPPORTED_PROTOCOL_VERSIONS,
  AgentComponentInvocationKind,
  type AgentComponentInvocationSyncItem,
  type AgentComponentInvocationSyncPartWithoutHash,
  type AgentComponentInvocationSyncProtocolVersion,
  AgentComponentInvocationUsageMeasurement,
  agentComponentInvocationSyncPartHashPreimage,
  agentComponentInvocationSyncProtocolVersionForItems,
  isSupportedAgentComponentInvocationSyncProtocolVersion,
} from "../agent-component-invocation.ts";
import {
  item,
  part,
} from "../agent-component-invocation-schema.test-helpers.ts";
import {
  agentComponentInvocationSyncBatchSchema,
  agentComponentInvocationSyncItemSchema,
} from "../agent-component-invocation-schema.ts";

const PRE_ISS10725_SUPPORTED_VERSIONS: readonly number[] = [1, 2, 3];

function olderApiRefusesVersionOutright(protocolVersion: number): boolean {
  return !PRE_ISS10725_SUPPORTED_VERSIONS.includes(protocolVersion);
}

function findingsItem(
  externalInvocationId: string,
  findingsEmitted: number,
  findingsInvalidated: number
) {
  return {
    ...item(externalInvocationId),
    findingsEmitted,
    findingsInvalidated,
  };
}

function findingsPart(items: unknown[]) {
  return {
    ...part(items),
    protocolVersion: AGENT_COMPONENT_INVOCATION_SYNC_FINDINGS_PROTOCOL_VERSION,
  };
}

function hashablePart(
  items: AgentComponentInvocationSyncItem[],
  protocolVersion: AgentComponentInvocationSyncProtocolVersion
): AgentComponentInvocationSyncPartWithoutHash {
  const { partHash: _partHash, ...rest } = part(items);
  return { ...rest, protocolVersion, items };
}

function batch(builtPart: ReturnType<typeof findingsPart>) {
  return {
    protocolVersion: builtPart.protocolVersion,
    parts: [builtPart],
  };
}

describe("findings funnel on the invocation sync protocol", () => {
  it("declares version 4 and accepts a part whose items carry findings", () => {
    const parsed = agentComponentInvocationSyncBatchSchema.safeParse(
      batch(
        findingsPart([
          findingsItem("invocation-1", 10, 3),
          findingsItem("invocation-2", 4, 0),
        ])
      )
    );

    expect(parsed.success).toBe(true);
    expect(parsed.data?.parts[0]?.items[0]).toMatchObject({
      findingsEmitted: 10,
      findingsInvalidated: 3,
    });
    expect(parsed.data?.parts[0]?.items[1]).toMatchObject({
      findingsEmitted: 4,
      findingsInvalidated: 0,
    });
  });

  it("puts version 5 in the supported set and answers the membership test", () => {
    expect(AGENT_COMPONENT_INVOCATION_SYNC_FINDINGS_PROTOCOL_VERSION).toBe(5);
    expect(
      AGENT_COMPONENT_INVOCATION_SYNC_SUPPORTED_PROTOCOL_VERSIONS
    ).toContain(5);
    expect(isSupportedAgentComponentInvocationSyncProtocolVersion(5)).toBe(
      true
    );
    expect(
      AGENT_COMPONENT_INVOCATION_SYNC_SUPPORTED_PROTOCOL_VERSIONS
    ).toContain(4);
  });

  it("chooses the version per part from its own items", () => {
    expect(
      agentComponentInvocationSyncProtocolVersionForItems([
        findingsItem("invocation-1", 1, 0),
      ])
    ).toBe(AGENT_COMPONENT_INVOCATION_SYNC_FINDINGS_PROTOCOL_VERSION);
    expect(
      agentComponentInvocationSyncProtocolVersionForItems([
        item("invocation-1"),
      ])
    ).toBe(AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION);
    expect(
      agentComponentInvocationSyncProtocolVersionForItems([
        {
          ...item("invocation-1"),
          kind: AgentComponentInvocationKind.Subagent,
          inputTokens: 100,
          usageMeasurement: AgentComponentInvocationUsageMeasurement.Measured,
        },
      ])
    ).toBe(AGENT_COMPONENT_INVOCATION_SYNC_MEASUREMENT_PROTOCOL_VERSION);
  });

  it("moves to v5 on a HALF-set pair too, so the skew answer is the retryable one", () => {
    expect(
      agentComponentInvocationSyncProtocolVersionForItems([
        { ...item("invocation-1"), findingsInvalidated: 1 },
      ])
    ).toBe(AGENT_COMPONENT_INVOCATION_SYNC_FINDINGS_PROTOCOL_VERSION);
  });

  it("refuses a findings part that UNDER-declares its version", () => {
    const parsed = agentComponentInvocationSyncBatchSchema.safeParse({
      protocolVersion:
        AGENT_COMPONENT_INVOCATION_SYNC_MEASUREMENT_PROTOCOL_VERSION,
      parts: [
        {
          ...part([findingsItem("invocation-1", 2, 1)]),
          protocolVersion:
            AGENT_COMPONENT_INVOCATION_SYNC_MEASUREMENT_PROTOCOL_VERSION,
        },
      ],
    });

    expect(parsed.success).toBe(false);
    expect(
      parsed.error?.issues.some(
        (issue) => issue.message === "telemetry_requires_protocol_version"
      )
    ).toBe(true);
  });

  it("makes an older API answer protocol_unsupported, never validation_failed", () => {
    const declared = agentComponentInvocationSyncProtocolVersionForItems([
      findingsItem("invocation-1", 10, 3),
    ]);

    expect(olderApiRefusesVersionOutright(declared)).toBe(true);
    expect(
      olderApiRefusesVersionOutright(
        AGENT_COMPONENT_INVOCATION_SYNC_MEASUREMENT_PROTOCOL_VERSION
      )
    ).toBe(false);
  });

  it("does not retroactively tighten the v3 telemetry-label rule", () => {
    const parsed = agentComponentInvocationSyncBatchSchema.safeParse(
      batch(
        findingsPart([
          findingsItem("invocation-1", 10, 3),
          {
            ...item("invocation-2"),
            kind: AgentComponentInvocationKind.Subagent,
            inputTokens: 100,
          },
        ])
      )
    );

    expect(parsed.success).toBe(true);
  });

  it("still requires the label once the part's own telemetry asks for it", () => {
    const parsed = agentComponentInvocationSyncBatchSchema.safeParse(
      batch(
        findingsPart([
          {
            ...item("invocation-1"),
            kind: AgentComponentInvocationKind.Subagent,
            inputTokens: 100,
            usageMeasurement: AgentComponentInvocationUsageMeasurement.Measured,
          },
          {
            ...item("invocation-2"),
            kind: AgentComponentInvocationKind.Subagent,
            inputTokens: 200,
            findingsEmitted: 1,
            findingsInvalidated: 0,
          },
        ])
      )
    );

    expect(parsed.success).toBe(false);
    expect(
      parsed.error?.issues.some(
        (issue) => issue.message === "telemetry_requires_usage_measurement"
      )
    ).toBe(true);
  });

  it("omits an absent pair from the hash preimage rather than nulling it", () => {
    const preimage = agentComponentInvocationSyncPartHashPreimage(
      hashablePart(
        [item("invocation-1")],
        AGENT_COMPONENT_INVOCATION_SYNC_PROTOCOL_VERSION
      )
    );

    expect(preimage).not.toContain("findingsEmitted");
    expect(preimage).not.toContain("findingsInvalidated");
    expect(preimage).not.toContain("null");
  });

  it("rejects an explicit null where omission is the contract", () => {
    const parsed = agentComponentInvocationSyncItemSchema.safeParse({
      ...item("invocation-1"),
      findingsEmitted: null,
      findingsInvalidated: null,
    });

    expect(parsed.success).toBe(false);
  });

  it("reconciles the part hash with the new fields present", () => {
    const built = findingsPart([findingsItem("invocation-1", 10, 3)]);
    const parsed = agentComponentInvocationSyncBatchSchema.safeParse(
      batch(built)
    );
    const parsedPart = parsed.data?.parts[0];

    expect(parsedPart).toBeDefined();
    expect(
      parsedPart === undefined
        ? null
        : agentComponentInvocationSyncPartHashPreimage(parsedPart)
    ).toBe(
      agentComponentInvocationSyncPartHashPreimage(
        hashablePart(
          [findingsItem("invocation-1", 10, 3)],
          AGENT_COMPONENT_INVOCATION_SYNC_FINDINGS_PROTOCOL_VERSION
        )
      )
    );
  });
});

describe("findings funnel validity at the ingest boundary", () => {
  it.each([
    ["emitted without invalidated", { findingsEmitted: 3 }],
    ["invalidated without emitted", { findingsInvalidated: 3 }],
  ])("rejects a half-set pair: %s", (_label, half) => {
    const parsed = agentComponentInvocationSyncItemSchema.safeParse({
      ...item("invocation-1"),
      ...half,
    });

    expect(parsed.success).toBe(false);
    expect(
      parsed.error?.issues.some(
        (issue) => issue.message === "findings_pair_incomplete"
      )
    ).toBe(true);
  });

  it("rejects an invalidated count that exceeds emitted", () => {
    const parsed = agentComponentInvocationSyncItemSchema.safeParse(
      findingsItem("invocation-1", 2, 3)
    );

    expect(parsed.success).toBe(false);
    expect(
      parsed.error?.issues.some(
        (issue) => issue.message === "findings_invalidated_exceeds_emitted"
      )
    ).toBe(true);
  });

  it.each([
    ["negative", -1, 0],
    ["fractional", 1.5, 0],
    ["past the safe-integer range", Number.MAX_SAFE_INTEGER + 2, 0],
    ["non-finite", Number.POSITIVE_INFINITY, 0],
  ])("rejects a %s count", (_label, emitted, invalidated) => {
    expect(
      agentComponentInvocationSyncItemSchema.safeParse(
        findingsItem("invocation-1", emitted, invalidated)
      ).success
    ).toBe(false);
  });

  it("rejects a blank string rather than coercing it to a measured zero", () => {
    expect(
      agentComponentInvocationSyncItemSchema.safeParse({
        ...item("invocation-1"),
        findingsEmitted: "",
        findingsInvalidated: "",
      }).success
    ).toBe(false);
  });

  it("accepts a genuine measured zero", () => {
    expect(
      agentComponentInvocationSyncItemSchema.safeParse(
        findingsItem("invocation-1", 0, 0)
      ).success
    ).toBe(true);
  });
});
