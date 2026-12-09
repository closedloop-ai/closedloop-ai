import { describe, expect, it } from "vitest";
import { parseDesktopAgentSessionsPayload } from "../desktop-agent-sessions-schema";
import { validDesktopAgentSessionsPayload as validPayload } from "./desktop-agent-sessions-handler-fixtures";

function parseWithSessionMetadata(metadata: unknown) {
  return parseDesktopAgentSessionsPayload({
    ...validPayload,
    sessions: [{ ...validPayload.sessions[0], metadata }],
  });
}

describe("desktop payload parse preserves a __proto__ metadata key (ISS-10177)", () => {
  it("keeps a top-level __proto__ on session metadata", () => {
    const result = parseWithSessionMetadata(
      JSON.parse('{"source":"desktop","__proto__":{"deep":1}}')
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      const stored = result.payload.sessions[0]?.metadata as Record<
        string,
        unknown
      >;
      expect(Object.keys(stored).sort()).toEqual(["__proto__", "source"]);
      // biome-ignore lint/suspicious/noProto: ISS-10177 regression — the hostile key IS the subject under test
      expect(stored.__proto__).toEqual({ deep: 1 });
      expect(Object.getPrototypeOf(stored)).toBe(Object.prototype);
    }
  });

  it("keeps a NESTED __proto__, which a top-level-only guard would miss", () => {
    const result = parseWithSessionMetadata(
      JSON.parse('{"outer":{"__proto__":{"deep":1},"keep":2}}')
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      const stored = result.payload.sessions[0]?.metadata as Record<
        string,
        unknown
      >;
      const outer = stored.outer as Record<string, unknown>;
      expect(Object.keys(outer).sort()).toEqual(["__proto__", "keep"]);
      // biome-ignore lint/suspicious/noProto: ISS-10177 regression — the hostile key IS the subject under test
      expect(outer.__proto__).toEqual({ deep: 1 });
    }
  });

  it("never pollutes Object.prototype while doing so", () => {
    parseWithSessionMetadata(JSON.parse('{"__proto__":{"polluted":true}}'));

    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});
