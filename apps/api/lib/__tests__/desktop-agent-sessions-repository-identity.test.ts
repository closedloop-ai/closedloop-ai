import { describe, expect, it } from "vitest";
import { parseDesktopAgentSessionsPayload } from "../desktop-agent-sessions-schema";
import { validDesktopAgentSessionsPayload as validPayload } from "./desktop-agent-sessions-handler-fixtures";

function parseWithRepositoryFullName(repositoryFullName: string | null) {
  const result = parseDesktopAgentSessionsPayload({
    ...validPayload,
    sessions: [
      {
        ...validPayload.sessions[0],
        attribution: {
          ...validPayload.sessions[0].attribution,
          repositoryFullName,
        },
      },
    ],
  });

  if (!result.ok) {
    throw new Error(`payload rejected: ${result.reason}`);
  }
  return result.payload.sessions[0]?.attribution?.repositoryFullName ?? null;
}

describe("synced session attribution — repository identity (ISS-4996)", () => {
  it.each([
    ["filesystem root", "/"],
    ["repeated slashes", "//"],
    ["slashes and whitespace", "  / "],
    ["empty string", ""],
    ["whitespace only", "   "],
  ])("nulls a %s repositoryFullName on ingest", (_label, value) => {
    expect(parseWithRepositoryFullName(value)).toBeNull();
  });

  it("preserves a well-formed remote verbatim", () => {
    expect(parseWithRepositoryFullName("closedloop-ai/closedloop-ai")).toBe(
      "closedloop-ai/closedloop-ai"
    );
  });

  it("trims a valid remote rather than rejecting it", () => {
    expect(parseWithRepositoryFullName("  acme/app  ")).toBe("acme/app");
  });

  it.each([
    ["a local-path remote", "my projects/repo"],
    ["a gitolite remote", "~user/repo"],
    ["a non-ASCII self-hosted owner", "Grüne/repo"],
    ["a single-segment name", "closedloop-ai"],
  ])(
    "keeps %s — the normalizer is permissive by design, not an owner/repo guard",
    (_label, value) => {
      expect(parseWithRepositoryFullName(value)).toBe(value);
    }
  );

  it("still accepts an absent repositoryFullName", () => {
    expect(parseWithRepositoryFullName(null)).toBeNull();
  });
});
