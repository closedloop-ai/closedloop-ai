import { GROK_SESSION_COLLECTION_FLAG_KEY } from "@repo/api/src/types/grok-session-collection-flag";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createDesktopMainFeatureFlagAssignmentStore,
  publishDesktopMainFeatureFlagAssignmentStore,
} from "../src/main/auth/desktop-feature-flag-assignment.js";
import { detectSessionMeshHarnessSupport } from "../src/main/session-mesh/session-mesh-harness-support.js";

vi.mock("../src/server/shell-path.js", () => ({
  getShellPath: () => Promise.resolve(""),
  resolveBinaryFromLoginShell: () =>
    Promise.resolve({ path: "", source: "fallback" }),
}));

const USER_ID = "user-grok-support";

afterEach(() => {
  publishDesktopMainFeatureFlagAssignmentStore(null);
});

function publishStore(payload: unknown) {
  const store = createDesktopMainFeatureFlagAssignmentStore({
    fetchAssignment: () => Promise.resolve(payload),
    retryDelaysMs: [],
  });
  publishDesktopMainFeatureFlagAssignmentStore(store);
  return store;
}

describe("detectSessionMeshHarnessSupport grok verdict", () => {
  it("leaves grok absent when no assignment store is published", async () => {
    const support = await detectSessionMeshHarnessSupport();
    expect("grok" in support).toBe(false);
  });

  it("leaves grok absent while the published assignment is still pending", async () => {
    publishStore({
      userId: USER_ID,
      resolved: true,
      flags: { [GROK_SESSION_COLLECTION_FLAG_KEY]: false },
    });
    const support = await detectSessionMeshHarnessSupport();
    expect("grok" in support).toBe(false);
  });

  it("reports grok unsupported once the assignment delivers the key off", async () => {
    const store = publishStore({
      userId: USER_ID,
      resolved: true,
      flags: { [GROK_SESSION_COLLECTION_FLAG_KEY]: false },
    });
    await store.resolveFor(USER_ID);
    const support = await detectSessionMeshHarnessSupport();
    expect(support.grok).toBe(false);
  });
});
