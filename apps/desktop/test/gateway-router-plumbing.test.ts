import assert from "node:assert/strict";
import type http from "node:http";
import { Readable } from "node:stream";
import { afterEach, test } from "vitest";
import { gatewayLog } from "../src/main/logging/gateway-logger.js";
import {
  GatewayRouter,
  UNHANDLED_REQUEST_ERROR_CODE,
} from "../src/server/router.js";
import { EMPTY_CAPABILITIES } from "../src/shared/contracts.js";
import {
  dispatchMockRequest,
  TestResponse,
} from "./gateway-server-test-doubles.js";

afterEach(() => {
  gatewayLog.clear();
});

function createRouter(
  overrides: Partial<ConstructorParameters<typeof GatewayRouter>[0]> = {}
): GatewayRouter {
  return new GatewayRouter({
    webAppOrigin: "https://app.closedloop.ai",
    machineName: "plumbing-test-machine",
    version: "0.1.0-test",
    capabilities: EMPTY_CAPABILITIES,
    getActivePort: () => 0,
    getGatewayId: () => "test-gateway-id",
    ...overrides,
  });
}

async function driveRouter(
  router: GatewayRouter,
  opts: {
    method?: string;
    url?: string;
    headers?: http.IncomingHttpHeaders;
  }
): Promise<TestResponse> {
  const stream = Readable.from([]) as Readable & {
    method?: string;
    url?: string;
    headers: http.IncomingHttpHeaders;
    socket: { remoteAddress?: string };
  };
  if (opts.method !== undefined) {
    stream.method = opts.method;
  }
  if (opts.url !== undefined) {
    stream.url = opts.url;
  }
  stream.headers = opts.headers ?? {};
  stream.socket = { remoteAddress: "127.0.0.1" };

  const response = new TestResponse();
  await router.handle(
    stream as unknown as http.IncomingMessage,
    response as unknown as http.ServerResponse
  );
  if (!response.finished) {
    await new Promise<void>((resolve) => response.once("finish", resolve));
  }
  return response;
}

test("non-health path returns 404 route-not-found JSON", async () => {
  const router = createRouter();
  const response = await dispatchMockRequest({
    router,
    method: "GET",
    path: "/totally-unknown-path",
  });
  assert.equal(response.statusCode, 404);
  assert.deepEqual(response.json(), { error: "route not found" });
});

test("a former /api/gateway/* operation path answers 404 (ISS-14019)", async () => {
  const router = createRouter();
  for (const [method, path] of [
    ["POST", "/api/gateway/git/pr"],
    ["GET", "/api/gateway/git/pr/list"],
    ["GET", "/api/gateway/repos"],
    ["GET", "/api/gateway/files/search"],
  ] as const) {
    const response = await dispatchMockRequest({ router, method, path });
    assert.equal(response.statusCode, 404, `${method} ${path}`);
    assert.deepEqual(response.json(), { error: "route not found" });
  }
});

test("undefined request method defaults to GET and undefined url defaults to /", async () => {
  const router = createRouter();
  const response = await driveRouter(router, {});
  assert.equal(response.statusCode, 404);
  assert.deepEqual(response.json(), { error: "route not found" });
});

const MALFORMED_REQUEST_TARGETS = ["http://[", "http://%"] as const;

const MAX_LOGGED_REQUEST_TARGET_CHARS = 120;

test("malformed request target answers 400 instead of crashing", async () => {
  for (const target of MALFORMED_REQUEST_TARGETS) {
    const router = createRouter();
    gatewayLog.clear();

    const response = await driveRouter(router, { method: "GET", url: target });

    assert.equal(response.statusCode, 400, `status for ${target}`);
    assert.deepEqual(response.json(), { error: "malformed request target" });
    const warnings = gatewayLog
      .getEntries()
      .filter(
        (entry) => entry.level === "warn" && entry.tag === "gateway-router"
      );
    assert.equal(warnings.length, 1, `one warn entry for ${target}`);
    assert.ok(
      warnings[0].message.startsWith("malformed_request_target "),
      `warn entry must carry the code, got: ${warnings[0].message}`
    );
    assert.ok(
      warnings[0].message.includes(`target=${target}`),
      `warn entry must name the rejected target, got: ${warnings[0].message}`
    );
  }
});

test("logged malformed target is capped so an unbounded one cannot flood the log", async () => {
  const router = createRouter();
  gatewayLog.clear();

  const target = `http://[${"a".repeat(4000)}`;
  const response = await driveRouter(router, { method: "GET", url: target });

  assert.equal(response.statusCode, 400);
  const logged = gatewayLog
    .getEntries()
    .filter((entry) => entry.tag === "gateway-router")
    .map((entry) => entry.message.split("target=")[1] ?? "");
  assert.equal(logged.length, 1);
  assert.equal(logged[0]?.length, MAX_LOGGED_REQUEST_TARGET_CHARS);
  assert.ok(
    target.startsWith(logged[0] ?? ""),
    "cap must truncate, not mangle"
  );
});

test("a health handler failure answers 500 without leaking it, and handle resolves", async () => {
  const router = createRouter({
    getGatewayId: () => {
      throw new Error("synthetic gateway id failure");
    },
  });
  gatewayLog.clear();

  const response = await driveRouter(router, {
    method: "GET",
    url: "/health",
  });

  assert.equal(response.statusCode, 500);
  assert.deepEqual(response.json(), { error: "internal error" });
  assert.equal(
    response.text().includes("synthetic gateway id failure"),
    false,
    "the 500 body must not leak the internal error"
  );
  const errors = gatewayLog
    .getEntries()
    .filter(
      (entry) => entry.level === "error" && entry.tag === "gateway-router"
    );
  assert.equal(errors.length, 1);
  assert.ok(errors[0].message.startsWith(`${UNHANDLED_REQUEST_ERROR_CODE} `));
});
