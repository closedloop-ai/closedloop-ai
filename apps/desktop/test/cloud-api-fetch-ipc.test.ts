import assert from "node:assert/strict";
import { BatchMutationRoute } from "@repo/api/src/types/batch-mutation-routes";
import { GRID_PREFERENCE_ROUTE } from "@repo/api/src/types/grid-preferences";
import { test } from "vitest";
import {
  DEFAULT_TIMEOUT_MS,
  resolveRequestTimeoutMs,
} from "../src/main/ipc/cloud-api-fetch-ipc.js";
import {
  CLOUD_API_FETCH_MAX_TIMEOUT_MS,
  CloudApiFetchErrorReason,
} from "../src/shared/cloud-api-fetch-contract.js";
import {
  API_ORIGIN,
  createHarness,
  NOT_ALLOWLISTED_ERROR,
  UNTRUSTED_EVENT,
} from "./cloud-api-fetch-ipc-test-harness.js";
import { deferred } from "./deferred.js";

const UNTRUSTED_SENDER_ERROR = /untrusted sender/;
const ORIGIN_UNSET_ERROR = /api origin unset/;
const SOCKET_HANG_UP_ERROR = /socket hang up/;
const GET_BODY_ERROR = /request bodies are not supported for GET/;
const BODY_READ_ERROR = /body stream aborted/;
const PLAIN_ROUTE_PATH = /^[a-z0-9/-]+$/;

const TRACE_COMMENTS_PATH = "/agent-sessions/sess-1/trace-comments";
const TRACE_COMMENT_MEMBER_PATH = `${TRACE_COMMENTS_PATH}/comment-1`;
const TRACE_COMMENT_REPLIES_PATH = `${TRACE_COMMENT_MEMBER_PATH}/replies`;

test("rejects untrusted senders before touching anything", async () => {
  const { invoke, fetchCalls } = createHarness();
  await assert.rejects(
    async () => await invoke({ path: "/agent-sessions" }, UNTRUSTED_EVENT),
    UNTRUSTED_SENDER_ERROR
  );
  assert.equal(fetchCalls.length, 0);
});

test("executes an authenticated request against the configured origin", async () => {
  const { invoke, fetchCalls } = createHarness();
  const result = await invoke({
    path: "/agent-sessions?limit=10",
    method: "GET",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer sentinel-from-renderer",
      "X-Organization-Id": "org-spoofed",
      "X-Evil": "1",
    },
  });

  assert.equal(fetchCalls.length, 1);
  const call = fetchCalls[0];
  assert.equal(call.url.toString(), `${API_ORIGIN}/agent-sessions?limit=10`);
  const headers = call.init.headers as Headers;
  assert.equal(headers.get("authorization"), "Bearer real-access-token");
  assert.equal(headers.get("x-organization-id"), "org-1");
  assert.equal(headers.get("content-type"), "application/json");
  assert.equal(headers.get("x-evil"), null);

  assert.equal(result.kind, "response");
  if (result.kind === "response") {
    assert.equal(result.status, 200);
    assert.equal(result.statusText, "OK");
    assert.deepEqual(JSON.parse(result.bodyText), { success: true, data: [] });
    assert.ok(
      result.headers.some(
        ([name, value]) =>
          name.toLowerCase() === "content-type" && value === "application/json"
      )
    );
  }
});

test("signed-out short-circuits to a 401 ApiResult envelope without fetching", async () => {
  const { invoke, fetchCalls } = createHarness({
    getAccessToken: () => Promise.resolve(null),
  });
  const result = await invoke({ path: "/agent-sessions" });
  assert.equal(fetchCalls.length, 0);
  assert.equal(result.kind, "response");
  if (result.kind === "response") {
    assert.equal(result.status, 401);
    assert.deepEqual(JSON.parse(result.bodyText), {
      success: false,
      error: "Desktop is not signed in.",
    });
  }
});

test("a response captured by an old account generation is withheld", async () => {
  let admission = {
    userId: "user-1",
    organizationId: "org-1",
    generation: 1,
  } as {
    userId: string;
    organizationId: string;
    generation: number;
  } | null;
  const fetchStarted = deferred<void>();
  const fetchResponse = deferred<Response>();
  const { invoke } = createHarness({
    getAccountAdmission: () => admission,
    fetchImpl: () => {
      fetchStarted.resolve();
      return fetchResponse.promise;
    },
  });

  const pending = invoke({ path: "/agent-sessions" });
  await fetchStarted.promise;
  admission = null;
  fetchResponse.resolve(
    new Response(JSON.stringify({ success: true, data: ["stale"] }), {
      status: 200,
    })
  );

  const result = await pending;
  assert.equal(result.kind, "response");
  if (result.kind === "response") {
    assert.equal(result.status, 401);
  }
});

test("a rejected fetch from an old account generation is withheld", async () => {
  let admission = {
    userId: "user-1",
    organizationId: "org-1",
    generation: 1,
  } as { userId: string; organizationId: string; generation: number } | null;
  const fetchStarted = deferred<void>();
  const fetchFailure = deferred<never>();
  const { invoke } = createHarness({
    getAccountAdmission: () => admission,
    fetchImpl: () => {
      fetchStarted.resolve();
      return fetchFailure.promise;
    },
  });

  const pending = invoke({ path: "/agent-sessions" });
  await fetchStarted.promise;
  admission = null;
  fetchFailure.reject(new Error("stale network failure"));

  const result = await pending;
  assert.equal(result.kind, "response");
  if (result.kind === "response") {
    assert.equal(result.status, 401);
  }
});

test("a rejected body read from an old account generation is withheld", async () => {
  let admission = {
    userId: "user-1",
    organizationId: "org-1",
    generation: 1,
  } as { userId: string; organizationId: string; generation: number } | null;
  const bodyStarted = deferred<void>();
  const bodyFailure = deferred<never>();
  const response = {
    headers: new Headers(),
    ok: true,
    status: 200,
    statusText: "OK",
    text: () => {
      bodyStarted.resolve();
      return bodyFailure.promise;
    },
  } as unknown as Response;
  const { invoke } = createHarness({
    getAccountAdmission: () => admission,
    fetchImpl: () => Promise.resolve(response),
  });

  const pending = invoke({ path: "/agent-sessions" });
  await bodyStarted.promise;
  admission = null;
  bodyFailure.reject(new Error("stale body failure"));

  const result = await pending;
  assert.equal(result.kind, "response");
  if (result.kind === "response") {
    assert.equal(result.status, 401);
  }
});

test("rejects paths that escape the configured origin", async () => {
  const { invoke, fetchCalls } = createHarness();

  for (const path of [
    "//evil.example/steal",
    "https://evil.example/steal",
    "steal",
  ]) {
    const result = await invoke({ path });
    assert.equal(result.kind, "network-error", `path ${path} must not fetch`);
  }
  assert.equal(fetchCalls.length, 0);
});

test("rejects malformed requests and disallowed methods", async () => {
  const { invoke, fetchCalls } = createHarness();

  for (const request of [
    null,
    "GET /x",
    { path: 42 },
    { path: "/x", headers: { a: 1 } },
    { path: "/x", body: { json: true } },
    { path: "/x", upstreamUrl: "https://evil.example" },
  ]) {
    const result = await invoke(request);
    assert.equal(result.kind, "network-error");
  }
  for (const method of ["TRACE", "OPTIONS", "HEAD"]) {
    const result = await invoke({ path: TRACE_COMMENTS_PATH, method });
    assert.equal(result.kind, "network-error", `${method} must be rejected`);
  }
  {
    const result = await invoke({
      path: TRACE_COMMENTS_PATH,
      method: "PUT",
      body: "{}",
    });
    assert.equal(result.kind, "network-error", "PUT must be rejected");
    if (result.kind === "network-error") {
      assert.match(result.message, NOT_ALLOWLISTED_ERROR);
    }
  }
  for (const method of ["POST", "PATCH", "PUT", "DELETE"]) {
    const result = await invoke({ path: "/x", method });
    assert.equal(result.kind, "network-error", `${method} /x must be rejected`);
    if (result.kind === "network-error") {
      assert.match(result.message, NOT_ALLOWLISTED_ERROR);
    }
  }
  assert.equal(fetchCalls.length, 0);
});

test("rejects a GET request body (bodies are for mutations only)", async () => {
  const { invoke, fetchCalls } = createHarness();
  const result = await invoke({ path: "/agent-sessions", body: '{"a":1}' });
  assert.equal(result.kind, "network-error");
  if (result.kind === "network-error") {
    assert.match(result.message, GET_BODY_ERROR);
  }
  assert.equal(fetchCalls.length, 0);
});

test("POST to an allowlisted trace-comments path round-trips with body + auth", async () => {
  const { invoke, fetchCalls } = createHarness(
    {},
    new Response(JSON.stringify({ id: "comment-1", body: "hi" }), {
      status: 201,
      statusText: "Created",
      headers: { "content-type": "application/json" },
    })
  );
  const body = JSON.stringify({ anchor: { traceId: "t" }, body: "hi" });
  const result = await invoke({
    path: TRACE_COMMENTS_PATH,
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer sentinel-from-renderer",
      "X-Organization-Id": "org-spoofed",
    },
    body,
  });

  assert.equal(fetchCalls.length, 1);
  const call = fetchCalls[0];
  assert.equal(call.url.toString(), `${API_ORIGIN}${TRACE_COMMENTS_PATH}`);
  assert.equal(call.init.method, "POST");
  assert.equal(call.init.body, body);
  const headers = call.init.headers as Headers;
  assert.equal(headers.get("authorization"), "Bearer real-access-token");
  assert.equal(headers.get("x-organization-id"), "org-1");
  assert.equal(headers.get("content-type"), "application/json");

  assert.equal(result.kind, "response");
  if (result.kind === "response") {
    assert.equal(result.status, 201);
    assert.deepEqual(JSON.parse(result.bodyText), {
      id: "comment-1",
      body: "hi",
    });
  }
});

test("POST reply, PATCH edit, and DELETE reach their allowlisted trace-comment routes", async () => {
  for (const { path, method } of [
    { path: TRACE_COMMENT_REPLIES_PATH, method: "POST" },
    { path: TRACE_COMMENT_MEMBER_PATH, method: "PATCH" },
    { path: TRACE_COMMENT_MEMBER_PATH, method: "DELETE" },
    { path: "/branches/br-1/trace-comments", method: "POST" },
    { path: "/branches/br-1/trace-comments/c-1", method: "DELETE" },
  ]) {
    const { invoke, fetchCalls } = createHarness();
    const result = await invoke({
      path,
      method,
      ...(method === "DELETE" ? {} : { body: "{}" }),
    });
    assert.equal(result.kind, "response", `${method} ${path} must fetch`);
    assert.equal(fetchCalls.length, 1);
    assert.equal(fetchCalls[0].init.method, method);
  }
});

test("POST and DELETE reach the allowlisted grid preference route", async () => {
  for (const { method, body } of [
    { method: "POST", body: "{}" },
    { method: "DELETE", body: undefined },
  ]) {
    const { invoke, fetchCalls } = createHarness();
    const result = await invoke({
      path: `${GRID_PREFERENCE_ROUTE}?gridKey=sessions`,
      method,
      ...(body === undefined ? {} : { body }),
    });

    assert.equal(result.kind, "response", `${method} must fetch`);
    assert.equal(fetchCalls.length, 1);
    assert.equal(fetchCalls[0].init.method, method);
    assert.equal(
      fetchCalls[0].url.toString(),
      `${API_ORIGIN}${GRID_PREFERENCE_ROUTE}?gridKey=sessions`
    );
  }
});

test("every route interpolated into an allowlist regex is plain path characters", () => {
  for (const route of [
    GRID_PREFERENCE_ROUTE,
    ...Object.values(BatchMutationRoute),
  ]) {
    assert.match(
      route,
      PLAIN_ROUTE_PATH,
      `${route} must not carry regex metacharacters`
    );
  }
});

test("POST reaches each batch-mutation route at its published versions, body byte-identical", async () => {
  for (const route of Object.values(BatchMutationRoute)) {
    for (const path of batchMutationPaths(route)) {
      const { invoke, fetchCalls } = createHarness();
      const body = JSON.stringify({ documentIds: ["d-1", "d-2"], route: path });
      const result = await invoke({
        path,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
      });

      assert.equal(result.kind, "response", `POST ${path} must fetch`);
      assert.equal(fetchCalls.length, 1, `POST ${path} must fetch once`);
      assert.equal(fetchCalls[0].init.method, "POST");
      assert.equal(fetchCalls[0].url.toString(), `${API_ORIGIN}${path}`);
      assert.equal(fetchCalls[0].init.body, body);
    }
  }
});

test("a query on a batch-mutation route is carried, not matched", async () => {
  const path = `${BatchMutationRoute.DocumentsMove}?x=/v2`;
  const { invoke, fetchCalls } = createHarness();
  const result = await invoke({ path, method: "POST", body: "{}" });
  assert.equal(result.kind, "response");
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url.toString(), `${API_ORIGIN}${path}`);
});

test("a batch-mutation body is passed through opaque: the bridge never rewrites it", async () => {
  const v1Body = JSON.stringify({
    sessionIds: ["s-1"],
    assigneeId: "user-2",
  });
  const serverAnswer = {
    success: true,
    data: { results: [{ id: "s-1", ok: false, reason: "unknown-reason" }] },
  };
  for (const path of [
    BatchMutationRoute.AgentSessionsAssign,
    `${BatchMutationRoute.AgentSessionsAssign}/v2`,
  ]) {
    const { invoke, fetchCalls } = createHarness(
      {},
      new Response(JSON.stringify(serverAnswer), {
        status: 200,
        statusText: "OK",
        headers: { "content-type": "application/json" },
      })
    );
    const result = await invoke({ path, method: "POST", body: v1Body });

    assert.equal(fetchCalls.length, 1);
    assert.equal(fetchCalls[0].init.body, v1Body);
    assert.equal(result.kind, "response");
    if (result.kind === "response") {
      assert.equal(result.status, 200);
      assert.deepEqual(JSON.parse(result.bodyText), serverAnswer);
    }
  }
});

test("rejects batch-mutation lookalikes and non-POST methods without fetching", async () => {
  const cases: { path: string; method: string }[] = [
    { path: `${BatchMutationRoute.DocumentsUpdateStatus}/v3`, method: "POST" },
    { path: `${BatchMutationRoute.DocumentsUpdateStatus}x`, method: "POST" },
    {
      path: `/documents/unknown?x=${BatchMutationRoute.DocumentsMove}`,
      method: "POST",
    },
    { path: `${BatchMutationRoute.DocumentsMove}/v3?x=/v2`, method: "POST" },
  ];
  for (const route of Object.values(BatchMutationRoute)) {
    for (const path of batchMutationPaths(route)) {
      cases.push({ path, method: "PATCH" }, { path, method: "DELETE" });
    }
  }
  for (const { path, method } of cases) {
    const { invoke, fetchCalls } = createHarness();
    const result = await invoke({ path, method, body: "{}" });
    assert.equal(
      result.kind,
      "network-error",
      `${method} ${path} must be rejected`
    );
    if (result.kind === "network-error") {
      assert.match(result.message, NOT_ALLOWLISTED_ERROR);
    }
    assert.equal(fetchCalls.length, 0, `${method} ${path} must not fetch`);
  }
});

test("rejects a mutation to a non-allowlisted path with the org token untouched", async () => {
  for (const { path, method } of [
    { path: "/agent-sessions/sess-1", method: "DELETE" },
    {
      path: "/agent-sessions/sess-1/trace-comments/c-1/replies",
      method: "PATCH",
    },
    { path: "/branches/br-1", method: "POST" },
    { path: "/organizations/org-1/members", method: "POST" },
    { path: "/agent-sessions/sess-1?x=/trace-comments", method: "POST" },
    {
      path: "/agent-sessions/sess-1/trace-comments/c-1/extra",
      method: "DELETE",
    },
  ]) {
    const { invoke, fetchCalls } = createHarness();
    const result = await invoke({ path, method, body: "{}" });
    assert.equal(
      result.kind,
      "network-error",
      `${method} ${path} must be rejected`
    );
    if (result.kind === "network-error") {
      assert.match(result.message, NOT_ALLOWLISTED_ERROR);
    }
    assert.equal(fetchCalls.length, 0, `${method} ${path} must not fetch`);
  }
});

test("rejects a write from an untrusted sender before the allowlist check", async () => {
  const { invoke, fetchCalls } = createHarness();
  await assert.rejects(
    async () =>
      await invoke(
        { path: TRACE_COMMENTS_PATH, method: "POST", body: "{}" },
        UNTRUSTED_EVENT
      ),
    UNTRUSTED_SENDER_ERROR
  );
  assert.equal(fetchCalls.length, 0);
});

test("a signed-out write short-circuits to 401 without fetching", async () => {
  const { invoke, fetchCalls } = createHarness({
    getAccessToken: () => Promise.resolve(null),
  });
  const result = await invoke({
    path: TRACE_COMMENTS_PATH,
    method: "POST",
    body: "{}",
  });
  assert.equal(fetchCalls.length, 0);
  assert.equal(result.kind, "response");
  if (result.kind === "response") {
    assert.equal(result.status, 401);
  }
});

test("a cross-origin write is rejected by the origin guard before the allowlist", async () => {
  const { invoke, fetchCalls } = createHarness();
  const result = await invoke({
    path: "//evil.example/agent-sessions/s/trace-comments",
    method: "POST",
    body: "{}",
  });
  assert.equal(result.kind, "network-error");
  assert.equal(fetchCalls.length, 0);
});

test("signed-out wins over a bad origin: 401 envelope, not a network error", async () => {
  const { invoke, fetchCalls } = createHarness({
    getAccessToken: () => Promise.resolve(null),
    resolveApiOrigin: () => {
      throw new Error("api origin unset");
    },
  });
  const result = await invoke({ path: "/agent-sessions" });
  assert.equal(result.kind, "response");
  if (result.kind === "response") {
    assert.equal(result.status, 401);
  }
  assert.equal(fetchCalls.length, 0);
});

test("maps an unconfigured API origin to a network error", async () => {
  const { invoke, fetchCalls } = createHarness({
    resolveApiOrigin: () => {
      throw new Error("api origin unset");
    },
  });
  const result = await invoke({ path: "/agent-sessions" });
  assert.equal(result.kind, "network-error");
  if (result.kind === "network-error") {
    assert.match(result.message, ORIGIN_UNSET_ERROR);
  }
  assert.equal(fetchCalls.length, 0);
});

test("maps a transport failure to a network error", async () => {
  const { invoke } = createHarness({
    fetchImpl: () => Promise.reject(new Error("socket hang up")),
  });
  const result = await invoke({ path: "/agent-sessions" });
  assert.equal(result.kind, "network-error");
  if (result.kind === "network-error") {
    assert.match(result.message, SOCKET_HANG_UP_ERROR);
  }
});

test("maps a response-body read failure to a network error", async () => {
  const brokenResponse = {
    status: 200,
    statusText: "OK",
    headers: new Headers({ "content-type": "application/json" }),
    text: () => Promise.reject(new Error("body stream aborted")),
  } as unknown as Response;
  const { invoke } = createHarness({
    fetchImpl: () => Promise.resolve(brokenResponse),
  });
  const result = await invoke({ path: "/agent-sessions" });
  assert.equal(result.kind, "network-error");
  if (result.kind === "network-error") {
    assert.match(result.message, BODY_READ_ERROR);
  }
});

test("marshals non-2xx responses as responses, not errors", async () => {
  const { invoke } = createHarness(
    {},
    new Response(JSON.stringify({ success: false, error: "nope" }), {
      status: 403,
      statusText: "Forbidden",
      headers: { "content-type": "application/json" },
    })
  );
  const result = await invoke({ path: "/agent-sessions" });
  assert.equal(result.kind, "response");
  if (result.kind === "response") {
    assert.equal(result.status, 403);
    assert.equal(result.statusText, "Forbidden");
  }
});

test("omits the org header when no identity is available, even if the renderer spoofs one", async () => {
  const { invoke, fetchCalls } = createHarness({ getIdentity: () => null });
  await invoke({
    path: "/agent-sessions",
    headers: { "X-Organization-Id": "org-spoofed" },
  });
  const headers = fetchCalls[0].init.headers as Headers;
  assert.equal(headers.get("x-organization-id"), null);
  assert.equal(headers.get("authorization"), "Bearer real-access-token");
});

test("a read carrying its own deadline reaches the network with that deadline armed", async () => {
  const readDeadlineMs = 120_000;
  const { invoke, fetchCalls } = createHarness({
    timeoutMs: CLOUD_API_FETCH_MAX_TIMEOUT_MS,
  });

  const { result, armedDeadlines } = await captureArmedDeadlines(() =>
    invoke({ path: "/agent-sessions", timeoutMs: readDeadlineMs })
  );

  assert.equal(fetchCalls.length, 1);
  assert.deepEqual(armedDeadlines, [readDeadlineMs]);
  assert.equal(result.kind, "response");
});

test("a request with NO deadline reaches the network on the main-owned default", async () => {
  const { invoke, fetchCalls } = createHarness();

  const { result, armedDeadlines } = await captureArmedDeadlines(() =>
    invoke({ path: "/agent-sessions" })
  );

  assert.equal(fetchCalls.length, 1);
  assert.deepEqual(armedDeadlines, [DEFAULT_TIMEOUT_MS]);
  assert.equal(result.kind, "response");
});

test("an unusable deadline loses only the override, never the request", async () => {
  for (const timeoutMs of [null, 0, -1, Number.NaN, "300000", {}]) {
    const { invoke, fetchCalls } = createHarness();

    const { result, armedDeadlines } = await captureArmedDeadlines(() =>
      invoke({ path: "/agent-sessions", timeoutMs })
    );

    assert.equal(
      result.kind,
      "response",
      `timeoutMs ${String(timeoutMs)} must not fail the request`
    );
    assert.equal(fetchCalls.length, 1);
    assert.deepEqual(
      armedDeadlines,
      [DEFAULT_TIMEOUT_MS],
      `timeoutMs ${String(timeoutMs)} must fall back to the main-owned default`
    );
  }
});

test("a deadline expiry is labeled as a timeout on the way back", async () => {
  const { invoke } = createHarness({
    fetchImpl: () => Promise.reject(timeoutAbortError()),
  });

  const result = await invoke({ path: "/agent-sessions", timeoutMs: 1000 });

  assert.equal(result.kind, "network-error");
  if (result.kind === "network-error") {
    assert.equal(result.reason, CloudApiFetchErrorReason.Timeout);
  }
});

test("a cause-wrapped timeout abort is still labeled a timeout", async () => {
  const wrapped = new Error("This operation was aborted");
  wrapped.name = "AbortError";
  wrapped.cause = timeoutAbortError();
  const { invoke } = createHarness({
    fetchImpl: () => Promise.reject(wrapped),
  });

  const result = await invoke({ path: "/agent-sessions", timeoutMs: 1000 });

  assert.equal(result.kind, "network-error");
  if (result.kind === "network-error") {
    assert.equal(result.reason, CloudApiFetchErrorReason.Timeout);
  }
});

test("a deadline that expires during the body read is labeled too", async () => {
  const { invoke } = createHarness(
    {},
    new Response(
      new ReadableStream({
        start(controller) {
          controller.error(timeoutAbortError());
        },
      })
    )
  );

  const result = await invoke({ path: "/agent-sessions", timeoutMs: 1000 });

  assert.equal(result.kind, "network-error");
  if (result.kind === "network-error") {
    assert.equal(result.reason, CloudApiFetchErrorReason.Timeout);
  }
});

test("an unclassified transport failure carries no reason at all", async () => {
  const { invoke } = createHarness({
    fetchImpl: () => Promise.reject(new Error("socket hang up")),
  });

  const result = await invoke({ path: "/agent-sessions", timeoutMs: 1000 });

  assert.equal(result.kind, "network-error");
  if (result.kind === "network-error") {
    assert.equal(result.reason, undefined);
    assert.equal(Object.hasOwn(result, "reason"), false);
    assert.match(result.message, SOCKET_HANG_UP_ERROR);
  }
});

test("resolveRequestTimeoutMs confines the renderer's ask to clamped reads", () => {
  assert.equal(resolveRequestTimeoutMs(120_000, 60_000, false), 120_000);
  assert.equal(resolveRequestTimeoutMs(120_000, 60_000, true), 60_000);
  assert.equal(
    resolveRequestTimeoutMs(CLOUD_API_FETCH_MAX_TIMEOUT_MS, undefined, true),
    DEFAULT_TIMEOUT_MS
  );
  assert.equal(resolveRequestTimeoutMs(1000, 60_000, true), 1000);
  assert.equal(resolveRequestTimeoutMs(0.5, 60_000, true), 1);
  assert.equal(
    resolveRequestTimeoutMs(
      CLOUD_API_FETCH_MAX_TIMEOUT_MS + 1,
      undefined,
      false
    ),
    CLOUD_API_FETCH_MAX_TIMEOUT_MS
  );
  assert.equal(
    resolveRequestTimeoutMs(Number.POSITIVE_INFINITY, undefined, false),
    CLOUD_API_FETCH_MAX_TIMEOUT_MS
  );
  assert.equal(resolveRequestTimeoutMs(1500.5, undefined, false), 1500);
  assert.equal(resolveRequestTimeoutMs(0.5, undefined, false), 1);
  assert.equal(resolveRequestTimeoutMs(undefined, 15_000, false), 15_000);
  assert.equal(
    resolveRequestTimeoutMs(undefined, undefined, false),
    DEFAULT_TIMEOUT_MS
  );
});

test("an allowlisted write keeps the main-owned bound even when it asks for more", async () => {
  const mainOwnedBoundMs = 30_000;
  const { invoke, fetchCalls } = createHarness({ timeoutMs: mainOwnedBoundMs });

  const { result, armedDeadlines } = await captureArmedDeadlines(() =>
    invoke({
      path: TRACE_COMMENTS_PATH,
      method: "POST",
      body: "{}",
      timeoutMs: CLOUD_API_FETCH_MAX_TIMEOUT_MS,
    })
  );

  assert.equal(fetchCalls.length, 1);
  assert.deepEqual(armedDeadlines, [mainOwnedBoundMs]);
  assert.equal(result.kind, "response");
});

function timeoutAbortError(): Error {
  return new DOMException(
    "The operation was aborted due to timeout",
    "TimeoutError"
  );
}

async function captureArmedDeadlines<T>(
  work: () => Promise<T>
): Promise<{ result: T; armedDeadlines: number[] }> {
  const armedDeadlines: number[] = [];
  const original = AbortSignal.timeout;
  AbortSignal.timeout = (ms: number) => {
    armedDeadlines.push(ms);
    return original.call(AbortSignal, ms);
  };
  try {
    return { result: await work(), armedDeadlines };
  } finally {
    AbortSignal.timeout = original;
  }
}

test("ISS-9701: a server 401 drops the cached access token", async () => {
  let invalidations = 0;
  const { invoke, fetchCalls } = createHarness(
    {
      onUnauthorized: () => {
        invalidations += 1;
      },
    },
    new Response(JSON.stringify({ success: false, error: "Unauthorized" }), {
      status: 401,
      statusText: "Unauthorized",
      headers: { "content-type": "application/json" },
    })
  );

  const result = await invoke({ path: "/agent-sessions" });

  assert.equal(fetchCalls.length, 1);
  assert.equal(result.kind, "response");
  if (result.kind === "response") {
    assert.equal(result.status, 401);
  }
  assert.equal(invalidations, 1);
});

test("ISS-9701: the 401 report names the token that was actually sent", async () => {
  const rejectedTokens: string[] = [];
  const { invoke } = createHarness(
    {
      getAccessToken: () => Promise.resolve("access-token-1"),
      onUnauthorized: (rejectedToken) => {
        rejectedTokens.push(rejectedToken);
      },
    },
    new Response(JSON.stringify({ success: false, error: "Unauthorized" }), {
      status: 401,
      statusText: "Unauthorized",
      headers: { "content-type": "application/json" },
    })
  );

  await invoke({ path: "/agent-sessions" });

  assert.deepEqual(rejectedTokens, ["access-token-1"]);
});

test("ISS-9701: a successful response never drops the cached access token", async () => {
  let invalidations = 0;
  const { invoke } = createHarness({
    onUnauthorized: () => {
      invalidations += 1;
    },
  });

  const result = await invoke({ path: "/agent-sessions" });

  assert.equal(result.kind, "response");
  assert.equal(invalidations, 0);
});

test("ISS-9701: a bare 403 never drops the cached access token", async () => {
  let invalidations = 0;
  const { invoke } = createHarness(
    {
      onUnauthorized: () => {
        invalidations += 1;
      },
    },
    new Response(JSON.stringify({ success: false, error: "Forbidden" }), {
      status: 403,
      statusText: "Forbidden",
      headers: { "content-type": "application/json" },
    })
  );

  const result = await invoke({ path: "/agent-sessions" });

  assert.equal(result.kind, "response");
  assert.equal(invalidations, 0);
});

function batchMutationPaths(route: string): string[] {
  return route.endsWith("/v2") ? [route] : [route, `${route}/v2`];
}
