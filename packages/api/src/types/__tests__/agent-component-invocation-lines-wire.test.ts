import { describe, expect, it } from "vitest";
import {
  AGENT_COMPONENT_INVOCATION_SYNC_LINES_PROTOCOL_VERSION,
  AGENT_COMPONENT_INVOCATION_SYNC_MEASUREMENT_PROTOCOL_VERSION,
  AGENT_COMPONENT_INVOCATION_SYNC_SUPPORTED_PROTOCOL_VERSIONS,
  AgentComponentInvocationKind,
  type AgentComponentInvocationSyncProtocolVersion,
  agentComponentInvocationSyncProtocolVersionForItems,
} from "../agent-component-invocation.ts";
import {
  item,
  part,
} from "../agent-component-invocation-schema.test-helpers.ts";
import { agentComponentInvocationSyncBatchSchema } from "../agent-component-invocation-schema.ts";

function linePart(
  items: unknown[],
  protocolVersion: AgentComponentInvocationSyncProtocolVersion = AGENT_COMPONENT_INVOCATION_SYNC_LINES_PROTOCOL_VERSION
) {
  return { ...part(items), protocolVersion };
}

function parse(
  items: unknown[],
  protocolVersion?: AgentComponentInvocationSyncProtocolVersion
) {
  return agentComponentInvocationSyncBatchSchema.safeParse({
    protocolVersion: AGENT_COMPONENT_INVOCATION_SYNC_LINES_PROTOCOL_VERSION,
    parts: [linePart(items, protocolVersion)],
  });
}

function messages(parsed: ReturnType<typeof parse>): string[] {
  return parsed.success
    ? []
    : parsed.error.issues.map((issue) => issue.message);
}

describe("invocation line attribution on the wire", () => {
  it("pins the wire version and the supported set to their literal values", () => {
    expect(AGENT_COMPONENT_INVOCATION_SYNC_LINES_PROTOCOL_VERSION).toBe(6);
    const supported: number[] = [
      ...AGENT_COMPONENT_INVOCATION_SYNC_SUPPORTED_PROTOCOL_VERSIONS,
    ];
    expect(supported.sort((left, right) => left - right)).toStrictEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
    ]);
  });

  it("derives the lines version for a part that also carries a lower-version field", () => {
    expect(
      agentComponentInvocationSyncProtocolVersionForItems([
        { ...item("toolu_a"), linesAdded: 12, linesRemoved: 4 },
        { ...item("toolu_b"), findingsEmitted: 10, findingsInvalidated: 3 },
      ])
    ).toBe(AGENT_COMPONENT_INVOCATION_SYNC_LINES_PROTOCOL_VERSION);
  });

  it("accepts a delta on a tool-kind item", () => {
    expect(
      parse([{ ...item("toolu_a"), linesAdded: 12, linesRemoved: 4 }]).success
    ).toBe(true);
  });

  it("carries each invocation's own delta, not one shared number", () => {
    const parsed = parse([
      { ...item("toolu_a"), linesAdded: 12, linesRemoved: 4 },
      { ...item("toolu_b"), linesAdded: 3, linesRemoved: 90 },
    ]);
    expect(parsed.success).toBe(true);
    const items = parsed.success ? parsed.data.parts[0].items : [];
    expect(items.map((entry) => entry.linesAdded)).toStrictEqual([12, 3]);
    expect(items.map((entry) => entry.linesRemoved)).toStrictEqual([4, 90]);
  });

  it("rejects a delta on a kind nothing measures lines for", () => {
    const parsed = parse([
      {
        ...item("toolu_a"),
        kind: AgentComponentInvocationKind.Subagent,
        linesAdded: 12,
        linesRemoved: 4,
      },
    ]);
    expect(messages(parsed)).toContain("lines_require_line_bearing_kind");
  });

  it("rejects an item carrying only the added half of a delta", () => {
    const parsed = parse([{ ...item("toolu_a"), linesAdded: 12 }]);
    expect(messages(parsed)).toContain("lines_require_both_halves");
  });

  it("rejects an item carrying only the removed half of a delta", () => {
    const parsed = parse([{ ...item("toolu_a"), linesRemoved: 4 }]);
    expect(messages(parsed)).toContain("lines_require_both_halves");
  });

  it("accepts an item carrying NEITHER half", () => {
    const parsed = parse([item("toolu_a")]);
    expect(parsed.success).toBe(true);
  });

  it("accepts a zero/zero delta — a call that changed nothing is not a half-written row", () => {
    const parsed = parse([
      { ...item("toolu_a"), linesAdded: 0, linesRemoved: 0 },
    ]);
    expect(parsed.success).toBe(true);
  });

  it("rejects a fractional line count", () => {
    const parsed = parse([
      { ...item("toolu_a"), linesAdded: 1.5, linesRemoved: 0 },
    ]);
    expect(messages(parsed)).toContain("invalid_line_count");
  });

  it("requires a line-carrying part to declare the lines protocol version", () => {
    const parsed = parse(
      [{ ...item("toolu_a"), linesAdded: 12, linesRemoved: 4 }],
      AGENT_COMPONENT_INVOCATION_SYNC_MEASUREMENT_PROTOCOL_VERSION
    );
    expect(messages(parsed)).toContain("telemetry_requires_protocol_version");
  });

  it("keeps a line-free part on the version it already declared", () => {
    expect(
      agentComponentInvocationSyncProtocolVersionForItems([item("toolu_a")])
    ).toBeLessThan(AGENT_COMPONENT_INVOCATION_SYNC_LINES_PROTOCOL_VERSION);
    expect(
      agentComponentInvocationSyncProtocolVersionForItems([
        { ...item("toolu_a"), linesAdded: 1, linesRemoved: 0 },
      ])
    ).toBe(AGENT_COMPONENT_INVOCATION_SYNC_LINES_PROTOCOL_VERSION);
  });
});
