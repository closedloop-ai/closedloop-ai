import { InsightsPeriod, InsightsScope } from "@repo/api/src/types/insights";
import type { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMockRequest,
  createMockRouteContext,
} from "@/__tests__/utils/auth-helpers";
import type { AuthenticatedHandler, RouteContext } from "@/lib/auth/with-auth";
import { TOKEN_CAPITALIZATION_REPORT_SERVER_FLAG } from "@/lib/feature-flags/server-feature-flags";

const mocks = vi.hoisted(() => ({
  isFeatureFlagEnabledForAnyIdentity: vi.fn(),
  fetchTokenCapitalization: vi.fn(),
}));

vi.mock("@/lib/auth/with-any-auth", async () => {
  const { createTestAuthContext } = await import(
    "@/__tests__/utils/auth-helpers"
  );
  return {
    withAnyAuth:
      (handler: AuthenticatedHandler<unknown>) =>
      (request: NextRequest, context: RouteContext) =>
        handler(createTestAuthContext(), request, context.params),
  };
});
vi.mock("@/lib/feature-flag-identity", () => ({
  isFeatureFlagEnabledForAnyIdentity: mocks.isFeatureFlagEnabledForAnyIdentity,
}));
vi.mock("../token-capitalization", () => ({
  fetchTokenCapitalization: mocks.fetchTokenCapitalization,
}));

const { GET } = await import("./route");

const REPORT = {
  windowStart: "2026-09-29T00:00:00.000Z",
  windowEnd: "2026-10-29T00:00:00.000Z",
  asOf: "2026-10-28T12:00:00.000Z",
  usage: [],
  projects: [],
  artifacts: [],
  sessionArtifacts: [],
};

function get(query: string) {
  return GET(
    createMockRequest({
      url: `http://localhost:3002/insights/token-capitalization?${query}`,
    }),
    createMockRouteContext({})
  );
}

describe("GET /insights/token-capitalization", () => {
  beforeEach(() => {
    mocks.fetchTokenCapitalization.mockResolvedValue(REPORT);
  });

  it("refuses with 404 and reads nothing while the flag is off", async () => {
    mocks.isFeatureFlagEnabledForAnyIdentity.mockResolvedValue(false);

    const response = await get("period=30&scope=org");

    expect(response.status).toBe(404);
    expect(mocks.fetchTokenCapitalization).not.toHaveBeenCalled();
    expect(mocks.isFeatureFlagEnabledForAnyIdentity).toHaveBeenCalledWith(
      TOKEN_CAPITALIZATION_REPORT_SERVER_FLAG,
      { userId: "test-user-id", clerkUserId: "clerk_test_user" },
      expect.any(String)
    );
  });

  it("rejects the unbounded all-time period", async () => {
    mocks.isFeatureFlagEnabledForAnyIdentity.mockResolvedValue(true);

    const response = await get("period=all&scope=org");

    expect(response.status).toBe(400);
    expect(mocks.fetchTokenCapitalization).not.toHaveBeenCalled();
  });

  it("reads the caller's organization for the selected window when the flag is on", async () => {
    mocks.isFeatureFlagEnabledForAnyIdentity.mockResolvedValue(true);

    const response = await get("period=30&scope=org");

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ data: REPORT });
    expect(mocks.fetchTokenCapitalization).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "test-org-id",
        userId: "test-user-id",
        scope: InsightsScope.Org,
      }),
      InsightsPeriod.Month
    );
  });
});
