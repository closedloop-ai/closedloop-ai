import { describe, expect, it } from "vitest";
import {
  ACCEPTED_AGENT_COMPONENT_SYNC_SCHEMA_VERSIONS,
  AGENT_COMPONENT_SYNC_SCHEMA_VERSION,
  AGENT_COMPONENT_SYNC_SCHEMA_VERSION_V1,
  isAcceptedAgentComponentSyncSchemaVersion,
  isAgentComponentSyncSchemaVersionSkew,
} from "../agent-component-sync-schema-version";

const MID_ROLLOUT = [1, 2] as const;

describe("component sync accepted schema versions", () => {
  it("accepts every member of a mid-rollout set, not just the newest", () => {
    for (const version of MID_ROLLOUT) {
      expect(
        isAcceptedAgentComponentSyncSchemaVersion(version, MID_ROLLOUT)
      ).toBe(true);
      expect(isAgentComponentSyncSchemaVersionSkew(version, MID_ROLLOUT)).toBe(
        false
      );
    }
  });

  it("treats a well-formed version outside the set as SKEW, so a deploy can clear it", () => {
    expect(isAcceptedAgentComponentSyncSchemaVersion(3, MID_ROLLOUT)).toBe(
      false
    );
    expect(isAgentComponentSyncSchemaVersionSkew(3, MID_ROLLOUT)).toBe(true);
  });

  it.each([
    { label: "absent", version: undefined },
    { label: "null", version: null },
    { label: "a numeric string", version: "1" },
    { label: "an object", version: {} },
    { label: "an array", version: [] },
    { label: "a fraction", version: 1.5 },
    { label: "zero", version: 0 },
    { label: "a negative version", version: -1 },
    {
      label: "a magnitude past the safe-integer range",
      version: Number.MAX_SAFE_INTEGER + 1,
    },
    { label: "NaN", version: Number.NaN },
    { label: "Infinity", version: Number.POSITIVE_INFINITY },
  ])(
    "refuses to call $label skew — no deploy would ever accept it",
    ({ version }) => {
      expect(
        isAcceptedAgentComponentSyncSchemaVersion(version, MID_ROLLOUT)
      ).toBe(false);
      expect(isAgentComponentSyncSchemaVersionSkew(version, MID_ROLLOUT)).toBe(
        false
      );
    }
  );

  it("ships a tuple built from named historical literals, with 1 still accepted", () => {
    expect([...ACCEPTED_AGENT_COMPONENT_SYNC_SCHEMA_VERSIONS]).toContain(1);
    expect(AGENT_COMPONENT_SYNC_SCHEMA_VERSION_V1).toBe(1);
  });

  it("stamps a version the cloud already accepts", () => {
    expect(
      isAcceptedAgentComponentSyncSchemaVersion(
        AGENT_COMPONENT_SYNC_SCHEMA_VERSION
      )
    ).toBe(true);
  });
});
