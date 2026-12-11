import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const SESSION_ID = "55555555-5555-4555-8555-555555555551";
const OWNER_ID = "22222222-2222-4222-8222-222222222222";
const RETIRED_OWNER_FIELD = "owner";

const mocks = vi.hoisted(() => ({
  user: {
    id: "22222222-2222-4222-8222-222222222221",
    organizationId: "11111111-1111-4111-8111-111111111111",
  },
  bulkAssignSessions: vi.fn(),
  bulkAssign: vi.fn(),
}));

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  withDb: (await import("@/__tests__/utils/mock-with-db")).mockWithDb(),
}));

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (request: NextRequest, context: { params: Promise<unknown> }) =>
      handler(
        { authMethod: "session", user: mocks.user },
        request,
        context.params
      ),
}));

vi.mock("@/lib/operation-receipts/operation-receipt-recorder", () => ({
  withOperationReceipts:
    (_kind: unknown, handler: (...args: unknown[]) => Promise<Response>) =>
    (auth: unknown, request: NextRequest, params: Promise<unknown>) =>
      handler(auth, request, params, {
        whenRecording: () => undefined,
        record: vi.fn(),
      }),
}));

vi.mock("../session-write-service", () => ({
  sessionWriteService: { bulkAssignSessions: mocks.bulkAssignSessions },
}));

vi.mock("../session-bulk-assign-item-service", () => ({
  sessionBulkAssignItemService: { bulkAssign: mocks.bulkAssign },
}));

import { POST as postV1 } from "./route";
import { POST as postV2 } from "./v2/route";

function request(url: string, body: unknown) {
  return new NextRequest(url, { method: "POST", body: JSON.stringify(body) });
}

const routeContext = { params: Promise.resolve({}) };

beforeEach(() => {
  vi.clearAllMocks();
});

describe("bulk-assign refuses an owner change (ISS-13560)", () => {
  it.each([
    ["v1", postV1, "https://api.example.test/agent-sessions/bulk-assign"],
    ["v2", postV2, "https://api.example.test/agent-sessions/bulk-assign/v2"],
  ] as const)(
    "%s answers field=owner with a 400 and writes nothing",
    async (_label, post, url) => {
      const response = await post(
        request(url, {
          sessionIds: [SESSION_ID],
          field: RETIRED_OWNER_FIELD,
          value: OWNER_ID,
        }),
        routeContext
      );

      expect(response.status).toBe(400);
      expect(mocks.bulkAssignSessions).not.toHaveBeenCalled();
      expect(mocks.bulkAssign).not.toHaveBeenCalled();
    }
  );
});
