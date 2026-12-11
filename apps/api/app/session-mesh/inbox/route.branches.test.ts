import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const mocks = vi.hoisted(() => ({
  authOptions: [] as unknown[],
  userId: "0199a1b2-0000-7000-8000-000000000002",
  organizationId: "0199a1b2-0000-7000-8000-000000000001",
  inboxPage: vi.fn(),
}));

vi.mock("../auth", async () => {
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
vi.mock("../service", () => ({
  sessionMeshService: { inboxPage: mocks.inboxPage },
}));

const URL_BASE = "https://api.example.test/session-mesh/inbox";
const CURSOR = "d:0199a1b2-0000-7000-8000-0000000000aa";
const context = { params: Promise.resolve({}) };

function get(params: Record<string, string>) {
  return GET(
    new NextRequest(`${URL_BASE}?${new URLSearchParams(params)}`),
    context
  );
}

describe("GET /session-mesh/inbox", () => {
  it("requires an agentId", async () => {
    const response = await get({});

    expect(response.status).toBe(400);
    expect(mocks.inboxPage).not.toHaveBeenCalled();
  });

  it("AC-8 reads the page after the cursor and returns the next cursor", async () => {
    const page = { messages: [{ id: CURSOR }], nextCursor: CURSOR };
    mocks.inboxPage.mockResolvedValue(page);

    const response = await get({ agentId: " agent-1 ", cursor: CURSOR });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, data: page });
    expect(mocks.inboxPage).toHaveBeenCalledWith({
      organizationId: mocks.organizationId,
      userId: mocks.userId,
      agentId: "agent-1",
      cursor: CURSOR,
    });
  });

  it("keeps the response an older Desktop reads: messages, and no cursor on a last page", async () => {
    mocks.inboxPage.mockResolvedValue({ messages: [] });

    const response = await get({ agentId: "agent-1" });

    expect(await response.json()).toEqual({
      success: true,
      data: { messages: [] },
    });
    expect(mocks.inboxPage).toHaveBeenCalledWith({
      organizationId: mocks.organizationId,
      userId: mocks.userId,
      agentId: "agent-1",
      cursor: undefined,
    });
  });

  it.each(["not-a-uuid", "0199a1b2-0000-7000-8000-0000000000aa"])(
    "rejects the cursor %s, which this read never issued",
    async (cursor) => {
      const response = await get({ agentId: "agent-1", cursor });

      expect(response.status).toBe(400);
      expect(mocks.inboxPage).not.toHaveBeenCalled();
    }
  );

  it("returns a 500 when the read throws", async () => {
    mocks.inboxPage.mockRejectedValue(new Error("db down"));

    const response = await get({ agentId: "agent-1" });

    expect(response.status).toBe(500);
  });
});
