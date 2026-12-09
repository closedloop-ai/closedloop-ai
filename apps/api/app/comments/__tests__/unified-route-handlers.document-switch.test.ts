import { DOCUMENT_COMMENTS_SWITCH_PATH } from "@repo/api/src/types/document-comments-switch";
import { beforeEach, describe, expect, it, vi } from "vitest";

let mockAuthContext: import("@/lib/auth/with-auth").AuthContext;

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => unknown) =>
    (request: unknown, context: { params: unknown }) =>
      handler(mockAuthContext, request, context.params),
}));

vi.mock("@repo/database", async () => {
  const { createDatabaseMockModule } = await import(
    "../../../__tests__/fixtures/mock-modules"
  );
  return createDatabaseMockModule();
});

import {
  createMockRequest,
  createMockRouteContext,
  createTestAuthContext,
} from "@/__tests__/utils/auth-helpers";
import { GET } from "@/app/comments/document-switch/route";

const ORG_ID = "0199d0f8-0000-7000-8000-000000000001";
const USER_ID = "0199d0f8-0000-7000-8000-000000000002";
const BASE = "http://localhost:3002/api";

beforeEach(() => {
  mockAuthContext = createTestAuthContext({
    user: {
      ...createTestAuthContext().user,
      id: USER_ID,
      organizationId: ORG_ID,
    },
  });
});

async function call() {
  const response = await GET(
    createMockRequest({
      url: `${BASE}${DOCUMENT_COMMENTS_SWITCH_PATH}`,
      method: "GET",
    }) as never,
    createMockRouteContext({}) as never
  );
  return { status: response.status, body: await response.json() };
}

describe(`GET ${DOCUMENT_COMMENTS_SWITCH_PATH}`, () => {
  it("answers unified for every org, in the shape installed clients read", async () => {
    await expect(call()).resolves.toEqual({
      status: 200,
      body: { success: true, data: { unified: true } },
    });
  });
});
