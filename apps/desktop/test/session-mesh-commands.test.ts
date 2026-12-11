import { sessionMeshPresenceValidator } from "@repo/api/src/types/session-mesh";
import { describe, expect, it, vi } from "vitest";
import {
  executeMeshCommand,
  meshCommandValidator,
} from "../src/main/session-mesh/session-mesh-commands.js";

const messageId = "821cb07e-2867-42fc-a77d-43d10f1ef4e4";
const presence = sessionMeshPresenceValidator.parse({
  agentId: "codex:current",
  workspace: { repository: "example.test/org/repo", revision: "sha" },
});
function command(operation: string, payload: Record<string, unknown> = {}) {
  return meshCommandValidator.parse({
    operation,
    agentId: presence.agentId,
    payload,
  });
}

describe("Session Mesh native commands", () => {
  it("list and context pass each roster entry's keys through unchanged, a label key included", async () => {
    const named = { agentId: "claude:a", label: "fleet-orchestrator" };
    const unnamed = { agentId: "claude:b" };
    const listPage = { agents: [named, unnamed] };
    const contextPage = { roster: [named, unnamed], inbox: [] };
    const request = vi.fn((endpoint: string) =>
      Promise.resolve(
        endpoint.startsWith("/session-mesh/related") ? contextPage : listPage
      )
    );

    expect(
      await executeMeshCommand(command("list"), presence, request)
    ).toEqual({ agents: [named, unnamed] });
    expect(
      await executeMeshCommand(command("context"), presence, request)
    ).toEqual({ roster: [named, unnamed], inbox: [] });
    expect(request.mock.calls.map(([endpoint]) => endpoint)).toEqual([
      "/session-mesh/presence",
      `/session-mesh/related?agentId=${encodeURIComponent(presence.agentId)}&repository=${encodeURIComponent(presence.workspace.repository)}`,
    ]);
  });

  it("forwards both context cursors and preserves returned held-history continuation", async () => {
    const page = {
      inbox: [{ messageId, status: "held" }],
      nextInboxCursor: messageId,
      nextRosterCursor: "claude:later",
    };
    const request = vi.fn().mockResolvedValue(page);
    expect(
      await executeMeshCommand(
        command("context", {
          cursor: "claude:peer/with space",
          inboxCursor: messageId,
        }),
        presence,
        request
      )
    ).toEqual(page);
    const url = new URL(request.mock.calls[0][0], "https://api.example.test");
    expect(url.pathname).toBe("/session-mesh/related");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      agentId: presence.agentId,
      repository: presence.workspace.repository,
      cursor: "claude:peer/with space",
      inboxCursor: messageId,
    });
  });

  it("AC-18 reads a published message's status by id or by idempotency key", async () => {
    const status = { message: { id: messageId }, deliveries: 1 };
    const request = vi.fn().mockResolvedValue(status);

    expect(
      await executeMeshCommand(
        command("status", { messageId }),
        presence,
        request
      )
    ).toEqual(status);
    await executeMeshCommand(
      command("status", { idempotencyKey: "docker budget 1" }),
      presence,
      request
    );

    expect(request.mock.calls.map((call) => call[0])).toEqual([
      `/session-mesh/messages/status?messageId=${messageId}`,
      "/session-mesh/messages/status?idempotencyKey=docker+budget+1",
    ]);
  });

  it.each([
    ["neither", {}],
    ["both", { messageId, idempotencyKey: "k" }],
  ])("refuses a status command naming %s", (_name, payload) => {
    const request = vi.fn();

    expect(() =>
      executeMeshCommand(command("status", payload), presence, request)
    ).toThrow();
    expect(request).not.toHaveBeenCalled();
  });

  it("AC-8 forwards the inbox cursor as the cloud issued it and returns the next one", async () => {
    const cursor = `d:${messageId}`;
    const page = { messages: [], nextCursor: `r:${messageId}` };
    const request = vi.fn().mockResolvedValue(page);
    expect(
      await executeMeshCommand(command("fetch", { cursor }), presence, request)
    ).toEqual(page);
    const url = new URL(request.mock.calls[0][0], "https://api.example.test");
    expect(url.pathname).toBe("/session-mesh/inbox");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      agentId: presence.agentId,
      cursor,
    });
  });

  it("reads the first inbox page when fetch carries no cursor", async () => {
    const request = vi.fn().mockResolvedValue({ messages: [] });
    await executeMeshCommand(command("fetch"), presence, request);
    expect(request).toHaveBeenCalledWith(
      `/session-mesh/inbox?agentId=${encodeURIComponent(presence.agentId)}`
    );
  });

  it("forwards the claims cursor and returns the next one (ISS-13419)", async () => {
    const cursor = `2026-10-29T20:00:00.000Z_${messageId}`;
    const page = { claims: [], nextCursor: cursor };
    const request = vi.fn().mockResolvedValue(page);
    expect(
      await executeMeshCommand(command("claims", { cursor }), presence, request)
    ).toEqual(page);
    const url = new URL(request.mock.calls[0][0], "https://api.example.test");
    expect(url.pathname).toBe("/session-mesh/claims");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      agentId: presence.agentId,
      cursor,
    });
    await executeMeshCommand(command("claims"), presence, request);
    expect(
      new URL(
        request.mock.calls[1][0],
        "https://api.example.test"
      ).searchParams.has("cursor")
    ).toBe(false);
  });

  it("omits absent context cursors", async () => {
    const request = vi.fn().mockResolvedValue({ inbox: [] });
    await executeMeshCommand(command("context"), presence, request);
    const query = new URL(request.mock.calls[0][0], "https://api.example.test")
      .searchParams;
    expect(query.has("cursor")).toBe(false);
    expect(query.has("inboxCursor")).toBe(false);
  });

  it.each([
    { cursor: "" },
    { cursor: "x".repeat(501) },
    { inboxCursor: "not-a-uuid" },
  ])(
    "rejects malformed context pagination before requesting: %j",
    (payload) => {
      const request = vi.fn();
      expect(() =>
        executeMeshCommand(command("context", payload), presence, request)
      ).toThrow();
      expect(request).not.toHaveBeenCalled();
    }
  );

  it.each(["useful", "conflict_resolved"])(
    "forwards %s attribution with current identity and stable retry key",
    async (kind) => {
      const request = vi.fn().mockResolvedValue({ event: { id: messageId } });
      const payload = {
        messageId,
        kind,
        agentId: "claude:spoofed",
        idempotencyKey: "one-observed-outcome",
        rationale:
          "Recipient used the shared caller list to resolve the overlap.",
        estimatedTimeSavedMinutes: 4,
        estimatedCostSavedUsd: 0.25,
      };
      await executeMeshCommand(command("feedback", payload), presence, request);
      await executeMeshCommand(command("feedback", payload), presence, request);
      expect(request).toHaveBeenCalledTimes(2);
      expect(request.mock.calls[0]).toEqual([
        "/session-mesh/feedback",
        { ...payload, agentId: presence.agentId },
      ]);
      expect(request.mock.calls[1]).toEqual(request.mock.calls[0]);
    }
  );

  it("does not invent a savings value when the recipient supplies no estimate", async () => {
    const request = vi.fn().mockResolvedValue({ event: { id: messageId } });
    await executeMeshCommand(
      command("feedback", {
        messageId,
        kind: "useful",
        idempotencyKey: "outcome-without-estimate",
        rationale: "The shared evidence answered the question.",
      }),
      presence,
      request
    );
    expect(request.mock.calls[0][1]).not.toHaveProperty(
      "estimatedTimeSavedMinutes"
    );
    expect(request.mock.calls[0][1]).not.toHaveProperty(
      "estimatedCostSavedUsd"
    );
  });

  it.each([
    { idempotencyKey: "" },
    { rationale: "" },
    { estimatedCostSavedUsd: -1 },
    { estimatedTimeSavedMinutes: "unknown" },
  ])("rejects invalid feedback without an external write: %j", (invalid) => {
    const request = vi.fn();
    expect(() =>
      executeMeshCommand(
        command("feedback", {
          messageId,
          kind: "useful",
          idempotencyKey: "outcome",
          rationale: "Observed recipient outcome",
          ...invalid,
        }),
        presence,
        request
      )
    ).toThrow();
    expect(request).not.toHaveBeenCalled();
  });
});
