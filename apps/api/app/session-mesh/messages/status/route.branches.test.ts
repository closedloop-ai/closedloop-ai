import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { GET } from "./route";

const mocks = vi.hoisted(() => ({
  authOptions: [] as unknown[],
  userId: "0199a1b2-0000-7000-8000-000000000002",
  organizationId: "0199a1b2-0000-7000-8000-000000000001",
  authoredMessageStatus: vi.fn(),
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
vi.mock("../../service", () => ({
  sessionMeshService: { authoredMessageStatus: mocks.authoredMessageStatus },
}));

const URL_BASE = "https://api.example.test/session-mesh/messages/status";
const MESSAGE_ID = "0199a1b2-0000-7000-8000-0000000000aa";
const context = { params: Promise.resolve({}) };

function get(params: Record<string, string>) {
  return GET(
    new NextRequest(`${URL_BASE}?${new URLSearchParams(params)}`),
    context
  );
}

describe("GET /session-mesh/messages/status", () => {
  it("AC-18 reads the caller's message by id and returns the service result", async () => {
    const status = { message: { id: MESSAGE_ID }, deliveries: 1 };
    mocks.authoredMessageStatus.mockResolvedValue(status);

    const response = await get({ messageId: MESSAGE_ID });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ success: true, data: status });
    expect(mocks.authoredMessageStatus).toHaveBeenCalledWith({
      organizationId: mocks.organizationId,
      userId: mocks.userId,
      messageId: MESSAGE_ID,
    });
  });

  it("AC-18 reads the caller's message by idempotency key", async () => {
    mocks.authoredMessageStatus.mockResolvedValue({
      message: { id: MESSAGE_ID },
      deliveries: 0,
    });

    await get({ idempotencyKey: "docker-budget-1" });

    expect(mocks.authoredMessageStatus).toHaveBeenCalledWith({
      organizationId: mocks.organizationId,
      userId: mocks.userId,
      idempotencyKey: "docker-budget-1",
    });
  });

  it("maps a null status to 404", async () => {
    mocks.authoredMessageStatus.mockResolvedValue(null);

    const response = await get({ messageId: MESSAGE_ID });

    expect(response.status).toBe(404);
  });

  it.each([
    ["neither", {}],
    ["both", { messageId: MESSAGE_ID, idempotencyKey: "k" }],
    ["a message id that is not a uuid", { messageId: "nope" }],
    ["an unsupported filter", { messageId: MESSAGE_ID, agentId: "claude:x" }],
  ])("rejects %s before reading", async (_name, params) => {
    const response = await get(params);

    expect(response.status).toBe(400);
    expect(mocks.authoredMessageStatus).not.toHaveBeenCalled();
  });

  it("returns a 500 when the read throws", async () => {
    mocks.authoredMessageStatus.mockRejectedValue(new Error("db down"));

    const response = await get({ messageId: MESSAGE_ID });

    expect(response.status).toBe(500);
  });
});
