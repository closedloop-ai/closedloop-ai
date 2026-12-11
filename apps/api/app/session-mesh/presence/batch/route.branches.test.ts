import { SESSION_MESH_PRESENCE_WRITE_FAILED_CODE } from "@repo/api/src/types/session-mesh";
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { POST } from "./route";

const WAKE_MESSAGE_ID = "0199a1b2-0000-7000-8000-0000000000aa";

const mocks = vi.hoisted(() => ({
  authOptions: [] as unknown[],
  userId: "0199a1b2-0000-7000-8000-000000000002",
  organizationId: "0199a1b2-0000-7000-8000-000000000001",
  upsertPresenceBatch: vi.fn(),
  recordWrite: () => Promise.resolve(),
}));

vi.mock("../../auth", async () => {
  const { createTestAuthContext } = await import(
    "@/__tests__/utils/auth-helpers"
  );
  const { buildSessionMeshAuthMock } = await import(
    "@/__tests__/support/session-mesh/with-session-mesh-auth.test-helpers"
  );
  return {
    withSessionMeshAuth: buildSessionMeshAuthMock(mocks, createTestAuthContext),
  };
});
vi.mock("../../mesh-write-receipt", () => ({
  recordSessionMeshWrite: () => mocks.recordWrite,
}));
vi.mock("../../service", () => ({
  sessionMeshService: { upsertPresenceBatch: mocks.upsertPresenceBatch },
}));

const URL_BASE = "https://api.example.test/session-mesh/presence/batch";
const context = { params: Promise.resolve({}) };

function presence(agentId: string) {
  return {
    agentId,
    harness: "claude",
    workspace: { repository: "github.com/org/repo", revision: "sha-1" },
  };
}

function post(body: unknown) {
  return POST(
    new NextRequest(URL_BASE, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
    context
  );
}

describe("POST /session-mesh/presence/batch", () => {
  it("hands the caller's presences to the service and returns its answer for each, with the pending wakes", async () => {
    const results = [
      { agentId: "claude:a", ok: true },
      {
        agentId: "claude:b",
        ok: false,
        code: SESSION_MESH_PRESENCE_WRITE_FAILED_CODE,
      },
    ];
    const wakes = [{ agentId: "claude:a", messageIds: [WAKE_MESSAGE_ID] }];
    mocks.upsertPresenceBatch.mockResolvedValue({ results, wakes });

    const response = await post({
      presences: [presence("claude:a"), presence("claude:b")],
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      success: true,
      data: { results, wakes },
    });
    expect(mocks.upsertPresenceBatch.mock.calls[0]?.[1]).toBe(
      mocks.recordWrite
    );
    expect(mocks.upsertPresenceBatch.mock.calls[0]?.[0]).toEqual({
      organizationId: mocks.organizationId,
      userId: mocks.userId,
      presences: [presence("claude:a"), presence("claude:b")],
    });
  });

  it("sends no wakes field when the service names none", async () => {
    mocks.upsertPresenceBatch.mockResolvedValue({
      results: [{ agentId: "claude:a", ok: true }],
      wakes: [],
    });

    const response = await post({ presences: [presence("claude:a")] });

    expect((await response.json()).data).not.toHaveProperty("wakes");
  });

  it.each([
    ["an empty batch", { presences: [] }],
    [
      "more than 50 presences",
      {
        presences: Array.from({ length: 51 }, (_, index) =>
          presence(`claude:${index}`)
        ),
      },
    ],
  ])("rejects %s before writing anything", async (_name, body) => {
    const response = await post(body);

    expect(response.status).toBe(400);
    expect(mocks.upsertPresenceBatch).not.toHaveBeenCalled();
  });

  it("requires the write scope", () => {
    expect(mocks.authOptions).toContainEqual({ requiredScopes: ["write"] });
  });

  it("maps a service that throws outside any one presence to a 500", async () => {
    mocks.upsertPresenceBatch.mockRejectedValue(new Error("db down"));

    const response = await post({ presences: [presence("claude:a")] });

    expect(response.status).toBe(500);
  });
});
