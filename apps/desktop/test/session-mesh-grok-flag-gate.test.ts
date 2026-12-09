import { SessionMeshHarness } from "@repo/api/src/types/session-mesh-harness";
import { afterEach, describe, expect, it } from "vitest";
import { publishDesktopMainFeatureFlagAssignmentStore } from "../src/main/auth/desktop-feature-flag-assignment.js";
import { SessionMeshCommandRejection } from "../src/main/session-mesh/session-mesh-hook-contract.js";
import { enableGrokSessionCollection } from "./grok-session-fixtures.js";
import {
  createMeshHarness,
  disposeMeshHarnesses,
  isPresencePost,
  meshCwd,
  meshEvent,
} from "./session-mesh-runtime-cov-iss11283-harness.js";

const GROK = SessionMeshHarness.Grok;

afterEach(() => {
  disposeMeshHarnesses();
  publishDesktopMainFeatureFlagAssignmentStore(null);
});

function grokStart() {
  return meshEvent(
    "SessionStart",
    { session_id: "session-1", cwd: meshCwd },
    GROK
  );
}

describe("the Grok key off", () => {
  it("refuses a Grok hook event and a Grok Mesh command", async () => {
    const h = createMeshHarness();
    const runtime = h.runtime();
    expect(await runtime.handle(grokStart())).toEqual({ awaitContext: false });
    await runtime.whenIdle();
    expect(h.count(isPresencePost)).toBe(0);
    await expect(
      runtime.handle(meshEvent("MeshCommand", { operation: "list" }, GROK))
    ).rejects.toBeInstanceOf(SessionMeshCommandRejection);
  });

  it("unregisters a live Grok session on the next heartbeat and keeps the Claude one", async () => {
    await enableGrokSessionCollection();
    const h = createMeshHarness();
    const runtime = h.runtime();
    await runtime.handle(grokStart());
    await runtime.handle(
      meshEvent("SessionStart", { session_id: "claude-1", cwd: meshCwd })
    );
    await runtime.whenIdle();
    expect(h.count(isPresencePost)).toBe(2);

    publishDesktopMainFeatureFlagAssignmentStore(null);
    h.requests.length = 0;
    runtime.start();
    await runtime.whenIdle();

    const deleted = h.requests
      .filter((request) => request.method === "DELETE")
      .map((request) => request.body);
    expect(deleted).toEqual([{ agentId: "grok:session-1" }]);
    const advertised = h.requests
      .filter((request) => request.method === "POST")
      .flatMap((request) => JSON.stringify(request.body));
    expect(advertised.join("")).not.toContain("grok:session-1");
  });
});
