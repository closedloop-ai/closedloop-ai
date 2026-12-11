import { API_KEY_SCOPES_UNRESOLVABLE_CODE } from "@repo/api/src/utils/api-key-scope-resolution.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiKeyVerificationStatus } from "../api-key-contract.js";

const ORIGINAL_ENV: Record<string, string | undefined> = {
  INTERNAL_API_SECRET: process.env.INTERNAL_API_SECRET,
  CLOSEDLOOP_API_URL: process.env.CLOSEDLOOP_API_URL,
};

process.env.INTERNAL_API_SECRET = "test-internal-secret";
process.env.CLOSEDLOOP_API_URL = "http://api.test";

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterEach(() => {
  for (const [key, value] of Object.entries(ORIGINAL_ENV)) {
    if (value === undefined) {
      Reflect.deleteProperty(process.env, key);
    } else {
      process.env[key] = value;
    }
  }
});

function refusal(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 401,
    headers: { "content-type": "application/json" },
  });
}

describe("verifyApiKeyDetailed", () => {
  it("reads the unresolvable-scopes refusal off the response code", async () => {
    const { verifyApiKeyDetailed } = await import("../api-client.js");
    fetchMock.mockResolvedValue(
      refusal({
        success: false,
        error: "Unauthorized",
        code: API_KEY_SCOPES_UNRESOLVABLE_CODE,
      })
    );

    expect(await verifyApiKeyDetailed("sk_live_x")).toEqual({
      status: ApiKeyVerificationStatus.UnresolvableScopes,
    });
  });

  it("treats a refusal with no code as a plain invalid key", async () => {
    const { verifyApiKeyDetailed } = await import("../api-client.js");
    fetchMock.mockResolvedValue(
      refusal({ success: false, error: "Unauthorized" })
    );

    expect(await verifyApiKeyDetailed("sk_live_x")).toEqual({
      status: ApiKeyVerificationStatus.Invalid,
    });
  });

  it("treats an unrecognized code as a plain invalid key", async () => {
    const { verifyApiKeyDetailed } = await import("../api-client.js");
    fetchMock.mockResolvedValue(
      refusal({ success: false, error: "Unauthorized", code: "some_new_code" })
    );

    expect(await verifyApiKeyDetailed("sk_live_x")).toEqual({
      status: ApiKeyVerificationStatus.Invalid,
    });
  });

  it("survives a refusal whose body is not JSON", async () => {
    const { verifyApiKeyDetailed } = await import("../api-client.js");
    fetchMock.mockResolvedValue(
      new Response("<html>gateway refused</html>", { status: 401 })
    );

    expect(await verifyApiKeyDetailed("sk_live_x")).toEqual({
      status: ApiKeyVerificationStatus.Invalid,
    });
  });

  it("returns the verified context on success", async () => {
    const { verifyApiKeyDetailed } = await import("../api-client.js");
    const context = {
      userId: "user_1",
      organizationId: "org_1",
      scopes: ["read"],
    };
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ success: true, data: context }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    );

    expect(await verifyApiKeyDetailed("sk_live_x")).toEqual({
      status: ApiKeyVerificationStatus.Ok,
      context,
    });
  });

  it("throws on a server error rather than reporting a refusal", async () => {
    const { verifyApiKeyDetailed } = await import("../api-client.js");
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: "boom" }), { status: 503 })
    );

    await expect(verifyApiKeyDetailed("sk_live_x")).rejects.toThrow();
  });
});
