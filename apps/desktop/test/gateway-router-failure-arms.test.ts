import assert from "node:assert/strict";
import type http from "node:http";
import { Readable } from "node:stream";
import { afterEach, test, vi } from "vitest";
import { gatewayLog } from "../src/main/logging/gateway-logger.js";
import {
  GatewayRouter,
  UNHANDLED_REQUEST_ERROR_CODE,
} from "../src/server/router.js";
import { EMPTY_CAPABILITIES } from "../src/shared/contracts.js";
import { TestResponse } from "./gateway-server-test-doubles.js";

const WEB_APP_ORIGIN = "https://app.closedloop.ai";

afterEach(() => {
  gatewayLog.clear();
  vi.restoreAllMocks();
});

function createRouter(
  overrides: Partial<ConstructorParameters<typeof GatewayRouter>[0]> = {}
): GatewayRouter {
  return new GatewayRouter({
    webAppOrigin: WEB_APP_ORIGIN,
    machineName: "failure-arms-test-machine",
    version: "0.1.0-test",
    capabilities: EMPTY_CAPABILITIES,
    getActivePort: () => 0,
    getGatewayId: () => "test-gateway-id",
    ...overrides,
  });
}

function buildRequest(opts: {
  method?: string;
  url?: string;
  headers?: http.IncomingHttpHeaders;
}): http.IncomingMessage {
  const stream = Readable.from([]) as Readable & {
    method?: string;
    url?: string;
    headers: http.IncomingHttpHeaders;
  };
  if (opts.method !== undefined) {
    stream.method = opts.method;
  }
  if (opts.url !== undefined) {
    stream.url = opts.url;
  }
  stream.headers = opts.headers ?? {};
  return stream as unknown as http.IncomingMessage;
}

function routerErrors(): string[] {
  return gatewayLog
    .getEntries()
    .filter(
      (entry) => entry.level === "error" && entry.tag === "gateway-router"
    )
    .map((entry) => entry.message);
}

test("a failure after headers were sent destroys the response instead of writing a 500", async () => {
  const response = new TestResponse();
  const destroy = vi.spyOn(response, "destroy");
  const router = createRouter({
    getGatewayId: () => {
      response.headersSent = true;
      throw new Error("failure after headers went out");
    },
  });

  await router.handle(
    buildRequest({ method: "GET", url: "/health" }),
    response as unknown as http.ServerResponse
  );

  assert.equal(destroy.mock.calls.length, 1);
  assert.equal(response.finished, false, "no body may follow sent headers");
  assert.equal(response.statusCode, 200, "status is left as it was");
  assert.equal(response.text(), "");
  assert.equal(routerErrors().length, 1);
});

test("a non-Error throw is logged as its string form, and a hand-built request with no method or url logs GET and an empty target", async () => {
  const response = new TestResponse();
  const destroy = vi.spyOn(response, "destroy");
  const nonErrorFailure: unknown = "plain string failure";
  const router = createRouter({
    getWebAppOrigin: () => {
      throw nonErrorFailure;
    },
  });

  await router.handle(
    buildRequest({}),
    response as unknown as http.ServerResponse
  );

  assert.equal(destroy.mock.calls.length, 0);
  assert.equal(response.statusCode, 500);
  assert.deepEqual(response.json(), { error: "internal error" });
  assert.deepEqual(routerErrors(), [
    `${UNHANDLED_REQUEST_ERROR_CODE} method=GET target= error=plain string failure status=500`,
  ]);
});

test("a failing hand-built request's lower-case method is logged upper-cased", async () => {
  const response = new TestResponse();
  const router = createRouter({
    getWebAppOrigin: () => {
      throw new Error("boom");
    },
  });

  await router.handle(
    buildRequest({ method: "get", url: "/health" }),
    response as unknown as http.ServerResponse
  );

  assert.deepEqual(routerErrors(), [
    `${UNHANDLED_REQUEST_ERROR_CODE} method=GET target=/health error=boom status=500`,
  ]);
});

test("a hand-built private-network header array is read from its first element", async () => {
  const response = new TestResponse();
  const router = createRouter();

  await router.handle(
    buildRequest({
      method: "GET",
      url: "/health",
      headers: {
        origin: WEB_APP_ORIGIN,
        "access-control-request-private-network": ["true", "false"],
      },
    }),
    response as unknown as http.ServerResponse
  );

  assert.equal(response.statusCode, 200);
  assert.equal(
    response.headers.get("access-control-allow-private-network"),
    "true"
  );
});

test("a hand-built private-network header array whose first element is not true grants nothing", async () => {
  const response = new TestResponse();
  const router = createRouter();

  await router.handle(
    buildRequest({
      method: "GET",
      url: "/health",
      headers: {
        origin: WEB_APP_ORIGIN,
        "access-control-request-private-network": ["false", "true"],
      },
    }),
    response as unknown as http.ServerResponse
  );

  assert.equal(
    response.headers.has("access-control-allow-private-network"),
    false
  );
});

test("a hand-built empty private-network header array is treated as absent", async () => {
  const response = new TestResponse();
  const router = createRouter();

  await router.handle(
    buildRequest({
      method: "GET",
      url: "/health",
      headers: {
        origin: WEB_APP_ORIGIN,
        "access-control-request-private-network": [],
      },
    }),
    response as unknown as http.ServerResponse
  );

  assert.equal(response.statusCode, 200);
  assert.equal(
    response.headers.has("access-control-allow-private-network"),
    false
  );
});
