import assert from "node:assert/strict";
import { test } from "vitest";
import { GatewayRouter } from "../src/server/router.js";
import {
  ADDITIONAL_TRUSTED_WEB_APP_ORIGINS,
  DEFAULT_WEB_APP_ORIGIN,
  EMPTY_CAPABILITIES,
} from "../src/shared/contracts.js";
import { dispatchMockRequest } from "./gateway-server-test-doubles.js";

const LEGACY_DEV_WEB_APP_ORIGIN = "http://127.0.0.1:3000";
const VARIES_ON_ORIGIN_RE = /\bOrigin\b/;

function createRouter(webAppOrigin: string): GatewayRouter {
  return new GatewayRouter({
    webAppOrigin,
    machineName: "cors-header-test-machine",
    version: "0.1.0-test",
    capabilities: EMPTY_CAPABILITIES,
    getActivePort: () => 19_432,
    getGatewayId: () => "cors-header-test-gateway",
  });
}

async function healthHeaders(
  webAppOrigin: string,
  requestOrigin: string | undefined
): Promise<Map<string, string | number | readonly string[]>> {
  const response = await dispatchMockRequest({
    router: createRouter(webAppOrigin),
    method: "GET",
    path: "/health",
    headers: requestOrigin === undefined ? {} : { origin: requestOrigin },
  });
  return response.headers;
}

test("the shipped default web-app origin is the production origin", () => {
  assert.equal(DEFAULT_WEB_APP_ORIGIN, "https://app.closedloop.ai");
});

test("health echoes the production origin and varies on Origin", async () => {
  const headers = await healthHeaders(
    DEFAULT_WEB_APP_ORIGIN,
    DEFAULT_WEB_APP_ORIGIN
  );

  assert.equal(
    headers.get("access-control-allow-origin"),
    DEFAULT_WEB_APP_ORIGIN
  );
  assert.match(String(headers.get("vary")), VARIES_ON_ORIGIN_RE);
});

test("health echoes a first-party stage origin", async () => {
  const stageOrigin = ADDITIONAL_TRUSTED_WEB_APP_ORIGINS[0];
  assert.ok(stageOrigin, "expected at least one additional trusted origin");

  const headers = await healthHeaders(DEFAULT_WEB_APP_ORIGIN, stageOrigin);

  assert.equal(headers.get("access-control-allow-origin"), stageOrigin);
});

test("health never answers a disallowed origin with a wildcard", async () => {
  const headers = await healthHeaders(
    DEFAULT_WEB_APP_ORIGIN,
    "https://evil.example.com"
  );

  const allowOrigin = String(headers.get("access-control-allow-origin"));
  assert.notEqual(allowOrigin, "*");
  assert.notEqual(allowOrigin, "https://evil.example.com");
  assert.equal(headers.get("access-control-allow-private-network"), undefined);
});

test("a gateway pointed at a local dev web app rejects the production origin", async () => {
  const headers = await healthHeaders(
    LEGACY_DEV_WEB_APP_ORIGIN,
    DEFAULT_WEB_APP_ORIGIN
  );

  assert.notEqual(
    headers.get("access-control-allow-origin"),
    DEFAULT_WEB_APP_ORIGIN
  );
  assert.equal(headers.get("access-control-allow-private-network"), undefined);
});

test("a non-browser request with no Origin still gets a usable ACAO", async () => {
  const headers = await healthHeaders(DEFAULT_WEB_APP_ORIGIN, undefined);

  assert.equal(
    headers.get("access-control-allow-origin"),
    DEFAULT_WEB_APP_ORIGIN
  );
});
