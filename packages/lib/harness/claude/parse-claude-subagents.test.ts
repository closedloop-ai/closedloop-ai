import { describe, expect, it } from "vitest";
import {
  deriveSidechainSubagentId,
  normalizeSidechainSubagentId,
  UNATTRIBUTED_SUBAGENT_ID,
} from "./parse-claude-subagents";

describe("normalizeSidechainSubagentId", () => {
  it("returns nativeId unchanged when providerAgentId is null", () => {
    expect(normalizeSidechainSubagentId("some-uuid-id", null)).toBe(
      "some-uuid-id"
    );
  });

  it("returns providerAgentId unchanged when it already starts with 'agent-'", () => {
    expect(
      normalizeSidechainSubagentId("ignored", "agent-a7bb59fb7a25cac2")
    ).toBe("agent-a7bb59fb7a25cac2");
  });

  it("prepends 'agent-' when providerAgentId is present but lacks the prefix", () => {
    expect(normalizeSidechainSubagentId("ignored", "a7bb59fb7a25cac2")).toBe(
      "agent-a7bb59fb7a25cac2"
    );
  });
});

describe("deriveSidechainSubagentId", () => {
  it("returns undefined for a non-sidechain entry", () => {
    expect(deriveSidechainSubagentId({})).toBeUndefined();
    expect(deriveSidechainSubagentId({ isSidechain: false })).toBeUndefined();
  });

  it("uses providerAgentId (agentId) as the nativeId when present", () => {
    const result = deriveSidechainSubagentId({
      isSidechain: true,
      agentId: "a7bb59fb7a25cac2",
    });
    expect(result).toBe("agent-a7bb59fb7a25cac2");
  });

  it("falls back to uuid when agentId is absent", () => {
    const result = deriveSidechainSubagentId({
      isSidechain: true,
      uuid: "uuid-fallback-id",
    });
    expect(result).toBe("uuid-fallback-id");
  });

  it("falls back to parentUuid when both agentId and uuid are absent", () => {
    const result = deriveSidechainSubagentId({
      isSidechain: true,
      parentUuid: "parent-uuid-id",
    });
    expect(result).toBe("parent-uuid-id");
  });

  it("falls back to sessionId when agentId, uuid, and parentUuid are all absent", () => {
    const result = deriveSidechainSubagentId({
      isSidechain: true,
      sessionId: "session-id-fallback",
    });
    expect(result).toBe("session-id-fallback");
  });

  it("returns UNATTRIBUTED_SUBAGENT_ID when no id can be recovered", () => {
    const result = deriveSidechainSubagentId({ isSidechain: true });
    expect(result).toBe(UNATTRIBUTED_SUBAGENT_ID);
  });

  it("normalizes with normalizeSidechainSubagentId when nativeId is the uuid (providerAgentId null)", () => {
    const result = deriveSidechainSubagentId({
      isSidechain: true,
      uuid: "raw-uuid",
    });
    expect(result).toBe("raw-uuid");
  });
});
