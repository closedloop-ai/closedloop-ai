import assert from "node:assert/strict";
import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { Priority } from "@repo/api/src/types/common";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { TagEntityType } from "@repo/api/src/types/tag";
import { test } from "vitest";
import {
  API_ORIGIN,
  createHarness,
} from "./cloud-api-fetch-ipc-test-harness.js";

const SESSION_ID = "55555555-5555-4555-8555-555555555551";
const BRANCH_ID = "66666666-6666-4666-8666-666666666661";
const PROJECT_ID = "77777777-7777-4777-8777-777777777771";
const TAG_ID = "88888888-8888-4888-8888-888888888881";

const SESSION_PATCH_PATH = `/agent-sessions/${SESSION_ID}`;
const BRANCH_PATCH_PATH = `/branches/${BRANCH_ID}`;
const ATTACH_BODY = JSON.stringify({
  entityId: SESSION_ID,
  entityType: TagEntityType.Artifact,
  surface: ArtifactStatusEditSurface.InlineCell,
  tagId: TAG_ID,
});

function detachQuery(entityType: string): string {
  return `/entity-tags?entityId=${SESSION_ID}&entityType=${entityType}&tagId=${TAG_ID}`;
}

test("admits attaching and detaching one artifact tag", async () => {
  for (const [method, path, body] of [
    ["POST", "/entity-tags", ATTACH_BODY],
    ["DELETE", detachQuery(TagEntityType.Artifact), undefined],
    [
      "DELETE",
      `${detachQuery(TagEntityType.Artifact)}&surface=${ArtifactStatusEditSurface.Detail}`,
      undefined,
    ],
  ] as const) {
    const { invoke, fetchCalls } = createHarness();

    const result = await invoke({
      path,
      method,
      headers: { "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body }),
    });

    assert.equal(result.kind, "response", `${method} ${path} must pass`);
    assert.equal(fetchCalls.length, 1, `${method} ${path} must fetch`);
    assert.equal(fetchCalls[0].url.toString(), `${API_ORIGIN}${path}`);
    assert.equal(fetchCalls[0].init.method, method);
  }
});

test("refuses a PROJECT or LOOP entityType on both halves", async () => {
  for (const entityType of [TagEntityType.Project, TagEntityType.Loop]) {
    for (const [method, path, body] of [
      [
        "POST",
        "/entity-tags",
        JSON.stringify({ entityId: SESSION_ID, entityType, tagId: TAG_ID }),
      ],
      ["DELETE", detachQuery(entityType), undefined],
    ] as const) {
      const { invoke, fetchCalls } = createHarness();

      const result = await invoke({
        path,
        method,
        headers: { "Content-Type": "application/json" },
        ...(body === undefined ? {} : { body }),
      });

      assert.equal(result.kind, "network-error", `${method} ${entityType}`);
      assert.equal(
        fetchCalls.length,
        0,
        `${method} ${entityType} must not fetch`
      );
    }
  }
});

test("refuses an entity-tag write that names no entityType", async () => {
  for (const [method, path, body] of [
    [
      "POST",
      "/entity-tags",
      JSON.stringify({ entityId: SESSION_ID, tagId: TAG_ID }),
    ],
    [
      "DELETE",
      `/entity-tags?entityId=${SESSION_ID}&tagId=${TAG_ID}`,
      undefined,
    ],
    ["DELETE", "/entity-tags", undefined],
  ] as const) {
    const { invoke, fetchCalls } = createHarness();

    const result = await invoke({
      path,
      method,
      headers: { "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body }),
    });

    assert.equal(result.kind, "network-error", `${method} ${path}`);
    assert.equal(fetchCalls.length, 0, `${method} ${path} must not fetch`);
  }
});

test("refuses an attach body carrying a key the contract does not", async () => {
  const { invoke, fetchCalls } = createHarness();

  const result = await invoke({
    path: "/entity-tags",
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      entityId: SESSION_ID,
      entityType: TagEntityType.Artifact,
      organizationId: SESSION_ID,
      tagId: TAG_ID,
    }),
  });

  assert.equal(result.kind, "network-error");
  assert.equal(fetchCalls.length, 0, "must not fetch");
});

test("refuses every other method on the entity-tag route", async () => {
  for (const method of ["PATCH", "PUT"]) {
    const { invoke, fetchCalls } = createHarness();

    const result = await invoke({
      path: "/entity-tags",
      method,
      body: ATTACH_BODY,
    });

    assert.equal(result.kind, "network-error", method);
    assert.equal(fetchCalls.length, 0, `${method} must not fetch`);
  }
});

test("refuses the paths around the entity-tag route", async () => {
  for (const path of [
    "/entity-tags/",
    `/entity-tags/${TAG_ID}`,
    "/entity-tagsx",
  ]) {
    for (const method of ["POST", "DELETE"]) {
      const { invoke, fetchCalls } = createHarness();

      const result = await invoke({
        path,
        method,
        ...(method === "POST" ? { body: ATTACH_BODY } : {}),
      });

      assert.equal(result.kind, "network-error", `${method} ${path}`);
      assert.equal(fetchCalls.length, 0, `${method} ${path} must not fetch`);
    }
  }
});

test("admits creating a tag and refuses everything around it", async () => {
  const created = createHarness();
  const createResult = await created.invoke({
    path: "/tags",
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "triage" }),
  });
  assert.equal(createResult.kind, "response", "POST /tags must pass");
  assert.equal(created.fetchCalls.length, 1, "POST /tags must fetch");

  for (const [method, path] of [
    ["DELETE", "/tags"],
    ["POST", "/tags/"],
    ["POST", `/tags/${TAG_ID}`],
    ["DELETE", `/tags/${TAG_ID}`],
    ["PUT", "/tags"],
    ["PATCH", "/tags"],
  ] as const) {
    const { invoke, fetchCalls } = createHarness();

    const result = await invoke({
      path,
      method,
      ...(method === "POST" ? { body: JSON.stringify({ name: "x" }) } : {}),
    });

    assert.equal(result.kind, "network-error", `${method} ${path}`);
    assert.equal(fetchCalls.length, 0, `${method} ${path} must not fetch`);
  }
});

test("leaves the batch tag route POST-only", async () => {
  for (const path of ["/entity-tags/batch", "/entity-tags/batch/v2"]) {
    const { invoke, fetchCalls } = createHarness();

    const result = await invoke({ path, method: "DELETE" });

    assert.equal(result.kind, "network-error", `DELETE ${path}`);
    assert.equal(fetchCalls.length, 0, `DELETE ${path} must not fetch`);
  }
});

test("admits a session project body, including the clear", async () => {
  for (const body of [
    { projectId: PROJECT_ID },
    { expectedProjectId: null, projectId: PROJECT_ID },
    { projectId: null },
  ]) {
    const { invoke, fetchCalls } = createHarness();

    const result = await invoke({
      path: SESSION_PATCH_PATH,
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    assert.equal(result.kind, "response", JSON.stringify(body));
    assert.equal(fetchCalls.length, 1, JSON.stringify(body));
  }
});

test("refuses a project body on the branch path", async () => {
  const { invoke, fetchCalls } = createHarness();

  const result = await invoke({
    path: BRANCH_PATCH_PATH,
    method: "PATCH",
    body: JSON.stringify({ projectId: PROJECT_ID }),
  });

  assert.equal(result.kind, "network-error");
  assert.equal(fetchCalls.length, 0, "must not fetch");
});

test("refuses a project body carrying anything else", async () => {
  for (const body of [
    { priority: Priority.High, projectId: PROJECT_ID },
    { name: "renamed", projectId: PROJECT_ID },
    { ownerUserId: SESSION_ID, projectId: PROJECT_ID },
    { projectId: PROJECT_ID, status: SESSION_STATUS.INACTIVE },
    { expectedProjectId: PROJECT_ID },
  ]) {
    const { invoke, fetchCalls } = createHarness();

    const result = await invoke({
      path: SESSION_PATCH_PATH,
      method: "PATCH",
      body: JSON.stringify(body),
    });

    assert.equal(result.kind, "network-error", JSON.stringify(body));
    assert.equal(fetchCalls.length, 0, JSON.stringify(body));
  }
});

test("still admits the priority and rename bodies it admitted before", async () => {
  for (const [path, body] of [
    [SESSION_PATCH_PATH, { priority: Priority.High }],
    [BRANCH_PATCH_PATH, { priority: null }],
    [
      SESSION_PATCH_PATH,
      { name: "renamed", surface: ArtifactStatusEditSurface.Detail },
    ],
  ] as const) {
    const { invoke, fetchCalls } = createHarness();

    const result = await invoke({
      path,
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    assert.equal(result.kind, "response", `${path} ${JSON.stringify(body)}`);
    assert.equal(fetchCalls.length, 1, `${path} ${JSON.stringify(body)}`);
  }
});

test("admits version-skewed surface provenance for server validation", async () => {
  for (const [path, body] of [
    [SESSION_PATCH_PATH, { priority: Priority.High, surface: "unknown" }],
    [SESSION_PATCH_PATH, { name: "renamed", surface: "unknown" }],
    [
      "/entity-tags",
      {
        entityId: SESSION_ID,
        entityType: TagEntityType.Artifact,
        surface: "unknown",
        tagId: TAG_ID,
      },
    ],
  ] as const) {
    const { invoke, fetchCalls } = createHarness();
    const result = await invoke({
      path,
      method: path === "/entity-tags" ? "POST" : "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    assert.equal(result.kind, "response", JSON.stringify(body));
    assert.equal(fetchCalls.length, 1, JSON.stringify(body));
  }

  const detached = createHarness();
  const detachResult = await detached.invoke({
    path: `${detachQuery(TagEntityType.Artifact)}&surface=unknown`,
    method: "DELETE",
  });
  assert.equal(detachResult.kind, "response");
  assert.equal(detached.fetchCalls.length, 1);
});
