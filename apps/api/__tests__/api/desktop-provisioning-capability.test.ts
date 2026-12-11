import { DesktopProvisioningPlatform } from "@repo/api/src/types/electron";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/desktop/provisioning-capability/route";
import {
  createMockRequest,
  createTestAuthContext,
} from "../utils/auth-helpers";

let authContext = createTestAuthContext();

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    async (request: unknown, context?: { params: Promise<unknown> }) =>
      handler(authContext, request, context?.params ?? Promise.resolve({})),
}));

describe("GET /desktop/provisioning-capability", () => {
  beforeEach(() => {
    authContext = createTestAuthContext();
  });

  it("reports automated provisioning disabled on the supported macOS platform", async () => {
    const response = await GET(
      createMockRequest({
        method: "GET",
        url: `https://api.closedloop.ai/desktop/provisioning-capability?platform=${DesktopProvisioningPlatform.Darwin}`,
      }),
      { params: Promise.resolve({}) }
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      success: true,
      data: {
        automatedManagedProvisioningEnabled: false,
        supportedPlatform: DesktopProvisioningPlatform.Darwin,
      },
    });
  });

  it("reports an unsupported platform with its reason", async () => {
    const response = await GET(
      createMockRequest({
        method: "GET",
        url: `https://api.closedloop.ai/desktop/provisioning-capability?platform=${DesktopProvisioningPlatform.Linux}`,
      }),
      { params: Promise.resolve({}) }
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      success: true,
      data: {
        automatedManagedProvisioningEnabled: false,
        supportedPlatform: null,
        unsupportedReason: "unsupported_platform",
      },
    });
  });
});
