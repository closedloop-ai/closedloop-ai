import assert from "node:assert/strict";
import { test } from "vitest";
import {
  API_ORIGIN,
  createHarness,
} from "./cloud-api-fetch-ipc-test-harness.js";

const SESSION_PATH = "/agent-sessions/55555555-5555-4555-8555-555555555551";
const BRANCH_PATH = "/branches/66666666-6666-4666-8666-666666666661";

const PRIORITY_BODY = JSON.stringify({
  priority: "HIGH",
  expectedPriority: null,
  surface: "inline_cell",
});

const REFUSED_BODIES = [
  JSON.stringify({ priority: "HIGH", name: "renamed" }),
  JSON.stringify({ priority: "HIGH", status: "inactive" }),
  JSON.stringify({
    priority: "HIGH",
    projectId: "77777777-7777-4777-8777-777777777771",
  }),
  JSON.stringify({
    priority: "HIGH",
    ownerUserId: "88888888-8888-4888-8888-888888888881",
  }),
  JSON.stringify({}),
  JSON.stringify({ surface: "sessions_grid" }),
  JSON.stringify([{ priority: "HIGH" }]),
  JSON.stringify("HIGH"),
  "null",
  "{not json",
];

test("allows the exact single session and branch priority PATCH routes", async () => {
  for (const path of [SESSION_PATH, BRANCH_PATH]) {
    const responseBody = { success: true, data: { id: "x", priority: "HIGH" } };
    const { invoke, fetchCalls } = createHarness(
      {},
      jsonResponse(responseBody)
    );

    const result = await invoke({
      path,
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: PRIORITY_BODY,
    });

    assert.equal(fetchCalls.length, 1, `${path} must fetch`);
    const call = fetchCalls[0];
    assert.equal(call.url.toString(), `${API_ORIGIN}${path}`);
    assert.equal(call.init.method, "PATCH");
    assert.equal(call.init.body, PRIORITY_BODY);
    const headers = call.init.headers as Headers;
    assert.equal(headers.get("authorization"), "Bearer real-access-token");
    assert.equal(result.kind, "response");
    if (result.kind === "response") {
      assert.deepEqual(JSON.parse(result.bodyText), responseBody);
    }
  }
});

test("admits a body carrying only `priority` — the guard and the surface are optional", async () => {
  const body = JSON.stringify({ priority: null });
  const { invoke, fetchCalls } = createHarness();

  const result = await invoke({
    path: SESSION_PATH,
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body,
  });

  assert.equal(result.kind, "response");
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].init.body, body);
});

test("refuses a body on the priority routes that carries neither admitted shape", async () => {
  for (const path of [SESSION_PATH, BRANCH_PATH]) {
    for (const body of [...REFUSED_BODIES, undefined]) {
      const { invoke, fetchCalls } = createHarness();

      const result = await invoke({
        path,
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        ...(body === undefined ? {} : { body }),
      });

      assert.equal(
        result.kind,
        "network-error",
        `${path} must refuse ${String(body)}`
      );
      assert.equal(fetchCalls.length, 0, `${path} must not fetch`);
    }
  }
});

test("bounds only the priority routes' bodies — a trace-comment PATCH keeps its own shape", async () => {
  const body = JSON.stringify({ body: "edited" });
  const { invoke, fetchCalls } = createHarness();

  const result = await invoke({
    path: `${SESSION_PATH}/trace-comments/comment-1`,
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body,
  });

  assert.equal(result.kind, "response");
  assert.equal(fetchCalls.length, 1);
});

test("still refuses every PATCH path around the two priority routes", async () => {
  for (const path of [
    "/agent-sessions",
    "/branches",
    `${SESSION_PATH}/tags`,
    `${BRANCH_PATH}/refresh`,
    `${BRANCH_PATH}/priority`,
    "/agent-sessions/bulk-assign",
    "/branches/usage",
    "/documents/77777777-7777-4777-8777-777777777771",
  ]) {
    const { invoke, fetchCalls } = createHarness();

    const result = await invoke({
      path,
      method: "PATCH",
      body: PRIORITY_BODY,
    });

    assert.equal(result.kind, "network-error", `${path} must be rejected`);
    assert.equal(fetchCalls.length, 0, `${path} must not fetch`);
  }
});

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    statusText: "OK",
    headers: { "content-type": "application/json" },
  });
}

test("admits a rename body on the session path, guarded and unguarded", async () => {
  for (const body of [
    JSON.stringify({ name: "renamed" }),
    JSON.stringify({ name: "renamed", expectedName: "before" }),
  ]) {
    const { invoke, fetchCalls } = createHarness();

    const result = await invoke({
      path: SESSION_PATH,
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body,
    });

    assert.equal(result.kind, "response", `must admit ${body}`);
    assert.equal(fetchCalls.length, 1, `must fetch for ${body}`);
    assert.equal(fetchCalls[0].init.body, body);
  }
});

test("keeps the branch path priority-only — a rename body is refused there", async () => {
  for (const body of [
    JSON.stringify({ name: "renamed" }),
    JSON.stringify({ name: "renamed", expectedName: "before" }),
  ]) {
    const { invoke, fetchCalls } = createHarness();

    const result = await invoke({
      path: BRANCH_PATH,
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body,
    });

    assert.equal(result.kind, "network-error", `branch must refuse ${body}`);
    assert.equal(fetchCalls.length, 0, "branch must not fetch");
  }
});

test("refuses a body pairing a rename with a priority on the session path", async () => {
  const { invoke, fetchCalls } = createHarness();

  const result = await invoke({
    path: SESSION_PATH,
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "renamed", priority: "HIGH" }),
  });

  assert.equal(result.kind, "network-error");
  assert.equal(fetchCalls.length, 0);
});

test("refuses a rename body that names only the expected name", async () => {
  const { invoke, fetchCalls } = createHarness();

  const result = await invoke({
    path: SESSION_PATH,
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ expectedName: "before" }),
  });

  assert.equal(result.kind, "network-error");
  assert.equal(fetchCalls.length, 0);
});
