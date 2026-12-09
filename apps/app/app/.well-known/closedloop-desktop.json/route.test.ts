import { afterEach, describe, expect, it, vi } from "vitest";

describe("GET /.well-known/closedloop-desktop.json", () => {
  afterEach(() => {
    vi.doUnmock("@/env");
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("returns the exact trusted Desktop config contract", async () => {
    const { GET } = await importRouteWithEnv();

    const response = GET(
      new Request(
        "https://app.closedloop.ai/.well-known/closedloop-desktop.json"
      )
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = await response.json();
    expect(Object.keys(body).sort()).toEqual([
      "apiOrigin",
      "onboardingProtocolVersion",
      "relayOrigin",
    ]);
    expect(body).toMatchObject({
      relayOrigin: "https://relay.closedloop.ai",
      onboardingProtocolVersion: "1",
    });
  });

  it("publishes the fixed relay origin for a local API origin", async () => {
    const { GET } = await importRouteWithEnv({
      NEXT_PUBLIC_API_URL: "http://localhost:3002",
    });

    const response = GET(
      new Request("http://localhost:3000/.well-known/closedloop-desktop.json")
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      apiOrigin: "http://localhost:3002",
      relayOrigin: "https://relay.closedloop.ai",
      onboardingProtocolVersion: "1",
    });
  });
});

async function importRouteWithEnv(
  overrides: { NEXT_PUBLIC_API_URL?: string } = {}
) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_API_URL", overrides.NEXT_PUBLIC_API_URL ?? undefined);
  vi.doMock("@/env", () => ({
    env: { NEXT_PUBLIC_API_URL: overrides.NEXT_PUBLIC_API_URL },
  }));
  return await import("./route");
}
