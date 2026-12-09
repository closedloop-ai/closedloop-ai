import { afterEach, describe, expect, it } from "vitest";
import { DesktopGatewayServer } from "../src/server/server.js";
import {
  DEFAULT_GATEWAY_PORT,
  EMPTY_CAPABILITIES,
} from "../src/shared/contracts.js";

const servers: DesktopGatewayServer[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    await server.stop();
  }
});

describe("DesktopGatewayServer health response", () => {
  it("reports the gateway id and onboarding state from the configured callbacks", () => {
    const server = new DesktopGatewayServer({
      host: "127.0.0.1",
      preferredPort: 45_678,
      fallbackPorts: [],
      webAppOrigin: "https://app.closedloop.ai",
      machineName: "iss11282-host",
      version: "9.9.9-test",
      capabilities: EMPTY_CAPABILITIES,
      getGatewayId: () => "gw-configured",
      getOnboardingCompleted: () => true,
    });
    servers.push(server);

    expect(server.getHealthResponse()).toEqual({
      status: "ok",
      machineName: "iss11282-host",
      capabilities: EMPTY_CAPABILITIES,
      gatewayId: "gw-configured",
      onboardingCompleted: true,
      version: "9.9.9-test",
      port: 45_678,
    });
  });

  it("createDefault omits the gateway id and reports onboarding false", () => {
    const server = DesktopGatewayServer.createDefault(
      "https://app.closedloop.ai",
      "iss11282-default",
      "1.0.0-test",
      EMPTY_CAPABILITIES
    );
    servers.push(server);

    const health = server.getHealthResponse();
    expect(health).toEqual({
      status: "ok",
      machineName: "iss11282-default",
      capabilities: EMPTY_CAPABILITIES,
      gatewayId: undefined,
      onboardingCompleted: false,
      version: "1.0.0-test",
      port: DEFAULT_GATEWAY_PORT,
    });
    expect(server.getAddress().getGatewayId?.()).toBe("");
  });
});
