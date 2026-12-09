import { afterEach, describe, expect, it } from "vitest";
import {
  createMeshHarness,
  disposeMeshHarnesses,
  type MeshRequest,
  meshRepository,
  sessionEvent,
} from "./session-mesh-runtime-cov-iss11283-harness.js";

const claimedPath = "apps/api/app/session-mesh/feedback/route.ts";
const otherPath = "apps/api/app/session-mesh/service.ts";
const OVERLAP = `Overlap: "${claimedPath}" with live peer codex:peer.`;

afterEach(() => {
  disposeMeshHarnesses();
});

function rosterWithPaths(paths: string[], extraPeers: string[] = []) {
  return (request: MeshRequest) =>
    request.method === "GET" && request.path === "/session-mesh/presence"
      ? Response.json({
          success: true,
          data: {
            agents: [
              rosterAgent("codex:peer", paths),
              ...extraPeers.map((agentId) => rosterAgent(agentId, [])),
            ],
          },
        })
      : undefined;
}

function rosterAgent(agentId: string, paths: string[]) {
  return {
    agentId,
    repository: meshRepository,
    revision: "rev-1",
    dirtyStateHash: null,
    configurationHash: null,
    harness: "codex",
    paths,
    user: { id: "peer-user", firstName: null, lastName: null },
    expiresAt: "2026-09-01T00:00:00.000Z",
  };
}

function editEvent(file: string, toolUseId: string) {
  return toolEvent("Edit", file, toolUseId);
}

function readEvent(file: string, toolUseId: string) {
  return toolEvent("Read", file, toolUseId);
}

function toolEvent(toolName: string, file: string, toolUseId: string) {
  return sessionEvent("PreToolUse", "session-1", {
    tool_name: toolName,
    tool_use_id: toolUseId,
    tool_input: { file_path: file },
  });
}

describe("Session Mesh publish cue (ISS-11432)", () => {
  it("asks once when the session edits a path a live peer is working on, and not again for the same overlap", async () => {
    const harness = createMeshHarness();
    harness.state.respond = rosterWithPaths([otherPath, claimedPath]);
    const runtime = harness.runtime();

    await runtime.handle(editEvent(claimedPath, "toolu_1"));
    await runtime.whenIdle();
    const first = (await runtime.handle(sessionEvent("AwaitContext")))
      .additionalContext;
    harness.state.respond = rosterWithPaths(
      [otherPath, claimedPath],
      ["codex:joined"]
    );
    await runtime.handle(editEvent(claimedPath, "toolu_2"));
    await runtime.whenIdle();
    const second = (await runtime.handle(sessionEvent("AwaitContext")))
      .additionalContext;

    expect(first?.split("\n")).toContain(OVERLAP);
    expect(first).not.toContain(otherPath);
    expect(second).toContain("codex:joined");
    expect(second).not.toContain("Overlap:");
  });

  it("asks again when the context that carried the cue went stale before any turn read it", async () => {
    const harness = createMeshHarness();
    harness.state.respond = rosterWithPaths([claimedPath]);
    const runtime = harness.runtime();

    await runtime.handle(editEvent(claimedPath, "toolu_1"));
    await runtime.whenIdle();
    harness.state.now += 61_000;
    const discarded = await runtime.handle(editEvent(claimedPath, "toolu_2"));
    await runtime.whenIdle();
    const next = (await runtime.handle(sessionEvent("AwaitContext")))
      .additionalContext;

    expect(discarded.additionalContext).toBeUndefined();
    expect(next?.split("\n")).toContain(OVERLAP);
  });

  it("stays silent on the next poll when only the delivered cue would differ", async () => {
    const harness = createMeshHarness();
    harness.state.respond = rosterWithPaths([claimedPath]);
    const runtime = harness.runtime();

    await runtime.handle(editEvent(claimedPath, "toolu_1"));
    await runtime.whenIdle();
    const first = (await runtime.handle(sessionEvent("AwaitContext")))
      .additionalContext;
    await runtime.handle(editEvent(claimedPath, "toolu_2"));
    await runtime.whenIdle();
    const second = await runtime.handle(sessionEvent("AwaitContext"));

    expect(first?.split("\n")).toContain(OVERLAP);
    expect(second.additionalContext).toBeUndefined();
  });

  it("does not ask when the live peer works on a different path", async () => {
    const harness = createMeshHarness();
    harness.state.respond = rosterWithPaths([otherPath]);
    const runtime = harness.runtime();

    await runtime.handle(editEvent(claimedPath, "toolu_1"));
    await runtime.whenIdle();
    const context = (await runtime.handle(sessionEvent("AwaitContext")))
      .additionalContext;

    expect(context).toContain("Live peers: codex:peer.");
    expect(context).not.toContain("Overlap:");
  });
  it("does not ask when the session only read the path a live peer is working on", async () => {
    const harness = createMeshHarness();
    harness.state.respond = rosterWithPaths([claimedPath]);
    const runtime = harness.runtime();

    await runtime.handle(readEvent(claimedPath, "toolu_1"));
    await runtime.whenIdle();
    const context = (await runtime.handle(sessionEvent("AwaitContext")))
      .additionalContext;

    expect(context).toContain("Live peers: codex:peer.");
    expect(context).not.toContain("Overlap:");
  });

  it("asks again when a newer poll replaced the context that carried the cue before any turn read it", async () => {
    const harness = createMeshHarness();
    let rosterReads = 0;
    harness.state.respond = (request) => {
      if (
        request.method === "GET" &&
        request.path === "/session-mesh/presence"
      ) {
        rosterReads += 1;
      }
      const joined = rosterReads > 1 ? ["codex:joined"] : [];
      return rosterWithPaths([claimedPath], joined)(request);
    };
    const runtime = harness.runtime();

    const edit = runtime.handle(editEvent(claimedPath, "toolu_1"));
    const read = runtime.handle(readEvent(otherPath, "toolu_2"));
    await Promise.all([edit, read]);
    await runtime.whenIdle();
    const replacing = (await runtime.handle(sessionEvent("AwaitContext")))
      .additionalContext;
    await runtime.handle(readEvent(otherPath, "toolu_3"));
    await runtime.whenIdle();
    const next = (await runtime.handle(sessionEvent("AwaitContext")))
      .additionalContext;

    expect(replacing).toContain("codex:joined");
    expect(replacing).not.toContain("Overlap:");
    expect(next?.split("\n")).toContain(OVERLAP);
  });
});
