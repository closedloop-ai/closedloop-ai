import { NotificationStateField } from "@repo/api/src/types/notification-api";
import { describe, expect, it } from "vitest";
import {
  API_ORIGIN,
  createHarness,
} from "./cloud-api-fetch-ipc-test-harness.js";

const artifactId = "019c24dc-9445-75ec-8136-c4e6d83147fa";
const threadId = "019c24dc-9445-75ec-8136-c4e6d83147fb";

const writes = [
  {
    method: "PATCH",
    path: "/notifications/state",
    body: {
      field: NotificationStateField.Read,
      value: true,
      target: { ids: [threadId] },
    },
  },
  {
    method: "PUT",
    path: "/notifications/preferences",
    body: { type: "mention", enabled: true },
  },
  {
    method: "PUT",
    path: `/notifications/subscriptions/${artifactId}`,
    body: { level: "all" },
  },
  {
    method: "DELETE",
    path: `/notifications/threads/${threadId}/subscription`,
    body: undefined,
  },
  { method: "DELETE", path: `/notifications/${threadId}`, body: undefined },
];

const refused = [
  { method: "PATCH", path: "/notifications" },
  { method: "PATCH", path: "/notifications/state/extra" },
  { method: "POST", path: "/notifications/state" },
  { method: "PUT", path: "/notifications/subscriptions" },
  { method: "DELETE", path: "/notifications/preferences" },
  { method: "DELETE", path: `/notifications/subscriptions/${artifactId}` },
  { method: "DELETE", path: `/notifications/threads/${threadId}` },
  { method: "DELETE", path: "/notifications/not-a-uuid" },
  { method: "DELETE", path: `/notifications/${threadId}/extra` },
];

describe("Inbox Desktop cloud admission", () => {
  it.each(writes)(
    "admits $method $path with main-held identity",
    async ({ path, method, body }) => {
      const harness = createHarness();
      const serialized = body === undefined ? undefined : JSON.stringify(body);
      const result = await harness.invoke({
        path,
        method,
        ...(serialized === undefined ? {} : { body: serialized }),
      });
      expect(result.kind).toBe("response");
      expect(harness.fetchCalls).toHaveLength(1);
      const request = harness.fetchCalls[0];
      expect(request.url.toString()).toBe(`${API_ORIGIN}${path}`);
      expect(request.init.body).toBe(serialized);
      const headers = new Headers(request.init.headers);
      expect(headers.get("authorization")).toBe("Bearer real-access-token");
    }
  );

  it.each(refused)("refuses $method $path", async ({ path, method }) => {
    const harness = createHarness();
    const result = await harness.invoke({ path, method, body: "{}" });
    expect(result.kind).toBe("network-error");
    expect(harness.fetchCalls).toHaveLength(0);
  });
});
