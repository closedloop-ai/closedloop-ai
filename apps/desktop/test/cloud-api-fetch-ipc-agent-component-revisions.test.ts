import assert from "node:assert/strict";
import { test } from "vitest";
import {
  API_ORIGIN,
  createHarness,
  NOT_ALLOWLISTED_ERROR,
} from "./cloud-api-fetch-ipc-test-harness.js";

const DETAIL_PATH = `/agent-components/${encodeURIComponent("subagent::reviewer")}`;
const REVISIONS_PATH = `${DETAIL_PATH}/versions`;
const BODY_REFUSED_ERROR = /request bodies are not supported for GET/;

test("forwards a Definition revision publish with main-held authentication and the body", async () => {
  const { invoke, fetchCalls } = createHarness();
  const body = JSON.stringify({ content: "edited", forkedFromHash: "abc" });

  const result = await invoke({ path: REVISIONS_PATH, method: "POST", body });

  assert.equal(result.kind, "response");
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url.toString(), `${API_ORIGIN}${REVISIONS_PATH}`);
  assert.equal(fetchCalls[0].init.body, body);
  assert.equal(
    (fetchCalls[0].init.headers as Headers).get("authorization"),
    "Bearer real-access-token"
  );
});

test("does not open sibling agent-component paths or other write methods", async () => {
  for (const [path, method] of [
    ["/agent-components/subagent%3A%3Areviewer", "POST"],
    ["/agent-components/a/b/versions", "POST"],
    ["/agent-components//versions", "POST"],
    [`${REVISIONS_PATH}/abc`, "POST"],
    [REVISIONS_PATH, "PATCH"],
    [REVISIONS_PATH, "PUT"],
    [REVISIONS_PATH, "DELETE"],
  ]) {
    const { invoke, fetchCalls } = createHarness();
    const result = await invoke({ path, method, body: "{}" });
    assert.equal(result.kind, "network-error", `${method} ${path}`);
    if (result.kind === "network-error") {
      assert.match(result.message, NOT_ALLOWLISTED_ERROR);
    }
    assert.equal(fetchCalls.length, 0);
  }
});

test("forwards the agent-component detail read with main-held authentication", async () => {
  const { invoke, fetchCalls } = createHarness();

  const result = await invoke({ path: DETAIL_PATH });

  assert.equal(result.kind, "response");
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url.toString(), `${API_ORIGIN}${DETAIL_PATH}`);
  assert.equal(fetchCalls[0].init.method, "GET");
  assert.equal(fetchCalls[0].init.body, undefined);
  assert.equal(
    (fetchCalls[0].init.headers as Headers).get("authorization"),
    "Bearer real-access-token"
  );
});

test("refuses a detail read that carries a body", async () => {
  const { invoke, fetchCalls } = createHarness();

  const result = await invoke({ path: DETAIL_PATH, method: "GET", body: "{}" });

  assert.equal(result.kind, "network-error");
  if (result.kind === "network-error") {
    assert.match(result.message, BODY_REFUSED_ERROR);
  }
  assert.equal(fetchCalls.length, 0);
});
