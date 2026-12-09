import { AgentSessionSyncMode } from "@repo/api/src/types/agent-session";
import {
  SYNCED_COMPONENT_VARIANTS_MAX,
  SyncedComponentVariantsTruncatedReason,
} from "@repo/api/src/types/synced-component-content";
import { describe, expect, it } from "vitest";
import { parseDesktopAgentComponentsPayload } from "../desktop-agent-components-parse";
import { AGENT_COMPONENT_SYNC_SCHEMA_VERSION } from "../desktop-agent-sessions-schema";

const VALID_BATCH_ID = "22222222-2222-4222-8222-222222222222";

const NUL_CHAR = String.fromCharCode(0);

function markerAwareComponent(overrides: Record<string, unknown> = {}) {
  return {
    externalId: "agent::reviewer",
    componentKind: "agent",
    componentKey: "reviewer",
    contentHash: "hash-primary",
    content: "PRIMARY BODY",
    variantsTruncated: true,
    variantsTruncatedReason: SyncedComponentVariantsTruncatedReason.FamilyCap,
    ...overrides,
  };
}

function preMarkerComponent(overrides: Record<string, unknown> = {}) {
  return {
    externalId: "agent::reviewer",
    componentKind: "agent",
    componentKey: "reviewer",
    contentHash: "hash-primary",
    content: "PRIMARY BODY",
    ...overrides,
  };
}

function payloadWith(component: Record<string, unknown>) {
  return {
    schemaVersion: AGENT_COMPONENT_SYNC_SCHEMA_VERSION,
    batchId: VALID_BATCH_ID,
    syncMode: AgentSessionSyncMode.Incremental,
    componentCount: 1,
    components: [component],
  };
}

function parseOneComponent(component: Record<string, unknown>) {
  const result = parseDesktopAgentComponentsPayload(payloadWith(component));
  if (!result.ok) {
    throw new Error(`entry point rejected the payload: ${result.reason}`);
  }
  const [parsed] = result.payload.components;
  return parsed;
}

describe("parseDesktopAgentComponentsPayload — ISS-5164 marker reachability", () => {
  it("carries an upgraded desktop's marker AND its cap reason through sanitize-then-validate", () => {
    const parsed = parseOneComponent(markerAwareComponent());

    expect(parsed.variantsTruncated).toBe(true);
    expect(parsed.variantsTruncatedReason).toBe(
      SyncedComponentVariantsTruncatedReason.FamilyCap
    );
  });

  it("carries an explicit `false`, which is the only thing that can clear a stale `true`", () => {
    const parsed = parseOneComponent(
      markerAwareComponent({
        variantsTruncated: false,
        variantsTruncatedReason: undefined,
      })
    );

    expect(parsed.variantsTruncated).toBe(false);
  });

  it("leaves a PRE-MARKER desktop's payload without the keys rather than defaulting them", () => {
    const parsed = parseOneComponent(preMarkerComponent());

    expect(Object.hasOwn(parsed, "variantsTruncated")).toBe(false);
    expect(Object.hasOwn(parsed, "variantsTruncatedReason")).toBe(false);
  });

  it("accepts a cap reason this cloud does not recognize instead of rejecting the batch", () => {
    const parsed = parseOneComponent(
      markerAwareComponent({ variantsTruncatedReason: "some_future_cap" })
    );

    expect(parsed.variantsTruncated).toBe(true);
    expect(parsed.variantsTruncatedReason).toBe("some_future_cap");
  });

  it("keeps the marker when the SANITIZER rewrites a sibling field", () => {
    const parsed = parseOneComponent(
      markerAwareComponent({ content: `PRIMARY${NUL_CHAR}BODY` })
    );

    expect(parsed.content).toBe("PRIMARYBODY");
    expect(parsed.variantsTruncated).toBe(true);
    expect(parsed.variantsTruncatedReason).toBe(
      SyncedComponentVariantsTruncatedReason.FamilyCap
    );
  });

  it("carries the variants the marker is ABOUT through the same path", () => {
    const parsed = parseOneComponent(
      markerAwareComponent({
        variants: [
          {
            contentHash: "hash-a",
            content: "REVISION A",
            format: "md",
            firstSeenAt: "2026-01-01T00:00:00.000Z",
            lastSeenAt: "2026-01-02T00:00:00.000Z",
          },
        ],
      })
    );

    expect(parsed.variants).toHaveLength(1);
    expect(parsed.variants?.[0]?.contentHash).toBe("hash-a");
  });

  it("marks the component truncated when THIS entry point is the thing that dropped revisions", () => {
    const parsed = parseOneComponent(
      markerAwareComponent({
        variantsTruncated: false,
        variantsTruncatedReason:
          SyncedComponentVariantsTruncatedReason.ByteBudget,
        variants: Array.from(
          { length: SYNCED_COMPONENT_VARIANTS_MAX + 1 },
          (_, index) => ({
            contentHash: `hash-${index}`,
            content: `REVISION ${index}`,
          })
        ),
      })
    );

    expect(parsed.variants).toHaveLength(SYNCED_COMPONENT_VARIANTS_MAX);
    expect(parsed.variantsTruncated).toBe(true);
    expect(parsed.variantsTruncatedReason).toBe(
      SyncedComponentVariantsTruncatedReason.FamilyCap
    );
  });
});

describe("parseDesktopAgentComponentsPayload — ISS-7560 rejection branches", () => {
  function validPayload(overrides: Record<string, unknown> = {}) {
    return { ...payloadWith(markerAwareComponent()), ...overrides };
  }

  function reasonFor(payload: unknown) {
    const result = parseDesktopAgentComponentsPayload(payload);
    if (result.ok) {
      throw new Error("entry point accepted a payload it should have rejected");
    }
    return result.reason;
  }

  it("rejects a pathologically deep body before the schema sees it", () => {
    let deep: unknown = "leaf";
    for (let index = 0; index < 250; index += 1) {
      deep = { nested: deep };
    }

    expect(reasonFor(validPayload({ desktopLocalTree: deep }))).toBe(
      "payload_nested_too_deeply"
    );
  });

  it("rethrows an unrecognised sanitizer failure UNCHANGED rather than reporting it as invalid", () => {
    const unrecognised = new Error("sanitizer exploded");
    const hostile = {};
    Object.defineProperty(hostile, "schemaVersion", {
      enumerable: true,
      get() {
        throw unrecognised;
      },
    });

    let thrown: unknown;
    try {
      parseDesktopAgentComponentsPayload(hostile);
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBe(unrecognised);
  });

  it("names schemaVersion when a desktop sends a version this cloud does not speak", () => {
    expect(
      reasonFor(
        validPayload({ schemaVersion: AGENT_COMPONENT_SYNC_SCHEMA_VERSION + 1 })
      )
    ).toBe("schema_version_invalid");
  });

  it("names batchId when the batch identifier is not a uuid", () => {
    expect(reasonFor(validPayload({ batchId: "not-a-uuid" }))).toBe(
      "batch_id_invalid"
    );
  });

  it("names syncMode when the mode is not one this cloud recognises", () => {
    expect(reasonFor(validPayload({ syncMode: "sideways" }))).toBe(
      "sync_mode_invalid"
    );
  });

  it("falls back to the generic reason for componentCount, which summarizeParseIssues has no arm for", () => {
    expect(reasonFor(validPayload({ componentCount: -1 }))).toBe(
      "payload_invalid"
    );
  });

  it("falls back to the generic reason for a malformed components array", () => {
    expect(
      reasonFor(validPayload({ components: [{ componentKind: "agent" }] }))
    ).toBe("payload_invalid");
  });

  it("does NOT reject a sanitized-key collision in a field the schema strips", () => {
    const collided = parseDesktopAgentComponentsPayload(
      payloadWith(
        markerAwareComponent({
          [`desktopLocal${NUL_CHAR}`]: "second",
          desktopLocal: "first",
        })
      )
    );

    expect(collided.ok).toBe(true);
  });
});
