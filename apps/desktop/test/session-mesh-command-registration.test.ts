import { spawn } from "node:child_process";
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { SESSION_MESH_NO_REPOSITORY } from "@repo/api/src/types/session-mesh";
import { afterEach, describe, expect, it } from "vitest";
import { AgentHookListener } from "../src/main/agent-monitor/agent-monitor-listener.js";
import { installSessionMeshCommandPack } from "../src/main/session-mesh/session-mesh-command-pack.js";
import { SessionMeshCommandRejection } from "../src/main/session-mesh/session-mesh-hook-contract.js";
import {
  createMeshHarness,
  disposeMeshHarnesses,
  identityB,
  isPresencePost,
  meshCwd,
  meshEvent,
  meshToken,
  sessionEvent,
} from "./session-mesh-runtime-cov-iss11283-harness.js";

const harnesses = ["claude", "codex"] as const;
const registeredMessage = "locally registered session in the current account";

afterEach(disposeMeshHarnesses);

function command(
  harness: (typeof harnesses)[number],
  data: Record<string, unknown>
) {
  return meshEvent("MeshCommand", { operation: "list", ...data }, harness);
}

describe("Session Mesh command registers its own session (ISS-12357)", () => {
  for (const harness of harnesses) {
    it(`${harness}: a command from a session Desktop never saw a hook from registers it, then lists`, async () => {
      const h = createMeshHarness();
      const runtime = h.runtime();
      const result = await runtime.handle(
        command(harness, {
          agentId: `${harness}:late-session`,
          sessionId: "late-session",
          cwd: meshCwd,
        })
      );
      expect(result.commandResult).toHaveProperty("agents");
      expect(h.resolveWorkspace).toHaveBeenCalledWith(meshCwd, undefined, []);
      expect(
        h.requests.find(
          (request) =>
            isPresencePost(request) &&
            request.body?.agentId === `${harness}:late-session`
        )?.body
      ).toMatchObject({ agentId: `${harness}:late-session`, harness });
    });
  }

  it("derives the Mesh ID from sessionId when the caller sends no agentId", async () => {
    const h = createMeshHarness();
    const runtime = h.runtime();
    await runtime.handle(
      command("codex", { sessionId: "thread-1", cwd: meshCwd })
    );
    expect(
      h.requests.some(
        (request) =>
          isPresencePost(request) && request.body?.agentId === "codex:thread-1"
      )
    ).toBe(true);
  });

  it("registers again after the session ended and dropped the live entry", async () => {
    const h = createMeshHarness();
    const runtime = h.runtime();
    await runtime.handle(sessionEvent("SessionStart", "s1"));
    await runtime.whenIdle();
    await runtime.handle(sessionEvent("SessionEnd", "s1"));
    await runtime.whenIdle();
    await expect(
      runtime.handle(command("claude", { agentId: "claude:s1" }))
    ).rejects.toThrow(registeredMessage);
    const result = await runtime.handle(
      command("claude", {
        agentId: "claude:s1",
        sessionId: "s1",
        cwd: meshCwd,
      })
    );
    expect(result.commandResult).toHaveProperty("agents");
  });

  it("keeps rejecting an old-handler payload that carries no identity fields", async () => {
    const h = createMeshHarness();
    const runtime = h.runtime();
    await expect(
      runtime.handle(command("claude", { agentId: "claude:never-seen" }))
    ).rejects.toThrow(registeredMessage);
    await expect(runtime.handle(command("claude", {}))).rejects.toThrow(
      registeredMessage
    );
    expect(h.resolveWorkspace).not.toHaveBeenCalled();
    expect(h.requests).toEqual([]);
  });

  it("never registers a session from an agentId that is not the shell's own", async () => {
    const h = createMeshHarness();
    const runtime = h.runtime();
    await expect(
      runtime.handle(
        command("claude", {
          agentId: "claude:someone-else",
          sessionId: "mine",
          cwd: meshCwd,
        })
      )
    ).rejects.toThrow("locally registered session");
    await expect(
      runtime.handle(
        command("codex", {
          agentId: "claude:mine",
          sessionId: "mine",
          cwd: meshCwd,
        })
      )
    ).rejects.toThrow("locally registered session");
    expect(h.resolveWorkspace).not.toHaveBeenCalled();
  });

  it("lets a subagent carrying its parent's shell session act as itself, not the parent", async () => {
    const h = createMeshHarness();
    const runtime = h.runtime();
    await runtime.handle(
      command("claude", {
        agentId: "claude:parent",
        sessionId: "parent",
        cwd: meshCwd,
      })
    );
    await runtime.handle(
      meshEvent(
        "SubagentStart",
        { agent_id: "child", session_id: "parent", cwd: meshCwd },
        "claude"
      )
    );
    await runtime.whenIdle();
    const result = await runtime.handle(
      command("claude", {
        agentId: "claude:child",
        sessionId: "parent",
        cwd: meshCwd,
      })
    );
    expect(result.commandResult).toHaveProperty("agents");
  });

  it("AC-9 refuses a command naming another session's agent, and that session's own subagent", async () => {
    const h = createMeshHarness();
    const runtime = h.runtime();
    for (const sessionId of ["mine", "theirs"]) {
      await runtime.handle(
        command("claude", {
          agentId: `claude:${sessionId}`,
          sessionId,
          cwd: meshCwd,
        })
      );
    }
    await runtime.handle(
      meshEvent(
        "SubagentStart",
        { agent_id: "their-child", session_id: "theirs", cwd: meshCwd },
        "claude"
      )
    );
    await runtime.whenIdle();
    const requestsBefore = h.requests.length;

    for (const agentId of ["claude:theirs", "claude:their-child"]) {
      await expect(
        runtime.handle(
          command("claude", { agentId, sessionId: "mine", cwd: meshCwd })
        )
      ).rejects.toThrow(registeredMessage);
    }
    expect(h.requests).toHaveLength(requestsBefore);
  });

  it("does not hand a session registered under another account to the current one", async () => {
    const h = createMeshHarness();
    const runtime = h.runtime();
    await runtime.handle(sessionEvent("SessionStart", "s1"));
    await runtime.whenIdle();
    h.state.identity = identityB;
    await expect(
      runtime.handle(
        command("claude", {
          agentId: "claude:s1",
          sessionId: "s1",
          cwd: meshCwd,
        })
      )
    ).rejects.toThrow(registeredMessage);
  });

  it("does not hand a registered session to the other harness", async () => {
    const h = createMeshHarness();
    const runtime = h.runtime();
    await runtime.handle(sessionEvent("SessionStart", "s1"));
    await runtime.whenIdle();
    await expect(
      runtime.handle(
        command("codex", {
          agentId: "claude:s1",
          sessionId: "s1",
          cwd: meshCwd,
        })
      )
    ).rejects.toThrow(registeredMessage);
  });

  it("tells a signed-out caller to sign in, not to register", async () => {
    const h = createMeshHarness();
    h.state.identity = null;
    const runtime = h.runtime();
    await expect(
      runtime.handle(command("claude", { sessionId: "s1", cwd: meshCwd }))
    ).rejects.toThrow("signed in");
  });

  it("AC-20 keeps a live session's registration when its shell runs a command from another repository", async () => {
    const h = createMeshHarness();
    h.resolveWorkspace.mockImplementation((cwd: string) =>
      Promise.resolve({
        repository: `github.com/org/${path.basename(cwd)}`,
        revision: "rev-1",
        paths: [],
        symbols: [],
      })
    );
    const runtime = h.runtime();
    const identity = { sessionId: "roamer" };
    await runtime.handle(command("claude", { ...identity, cwd: "/work/a" }));
    await runtime.handle(command("claude", { ...identity, cwd: "/work/b" }));
    await runtime.handle(command("claude", { ...identity, cwd: "/work/b" }));
    expect(h.resolveWorkspace).toHaveBeenCalledTimes(1);
    const repositories = h.requests
      .filter((request) => isPresencePost(request))
      .map(
        (request) =>
          (request.body as { workspace: { repository: string } }).workspace
            .repository
      );
    expect(repositories).toEqual(["github.com/org/a"]);
  });

  it("AC-20 answers a live session's command from a directory that is not a repository", async () => {
    const h = createMeshHarness();
    const runtime = h.runtime();
    await runtime.handle(
      command("claude", { sessionId: "roamer", cwd: meshCwd })
    );
    h.resolveWorkspace.mockRejectedValue(new Error("not a git repository"));

    const result = await runtime.handle(
      command("claude", { sessionId: "roamer", cwd: "/private/tmp" })
    );

    expect(result.commandResult).toHaveProperty("agents");
    expect(h.resolveWorkspace).toHaveBeenCalledTimes(1);
  });

  it("AC-30 registers a never-seen session from a directory outside any repository and lets it publish by name", async () => {
    const h = createMeshHarness();
    h.resolveWorkspace.mockResolvedValue({
      repository: SESSION_MESH_NO_REPOSITORY,
      revision: SESSION_MESH_NO_REPOSITORY,
      paths: [],
      symbols: [],
    });
    const runtime = h.runtime();

    const result = await runtime.handle(
      meshEvent(
        "MeshCommand",
        {
          operation: "publish",
          sessionId: "orchestrator",
          cwd: "/plain/directory",
          payload: {
            kind: "request",
            summary: "reservation",
            idempotencyKey: "from-plain-directory",
            recipientAgentIds: ["claude:other"],
          },
        },
        "claude"
      )
    );

    expect(result.commandResult).toMatchObject({ accepted: true });
    expect(
      h.requests.find(
        (request) =>
          isPresencePost(request) &&
          request.body?.agentId === "claude:orchestrator"
      )?.body
    ).toMatchObject({
      workspace: {
        repository: SESSION_MESH_NO_REPOSITORY,
        revision: SESSION_MESH_NO_REPOSITORY,
      },
    });
    expect(
      h.requests.find((request) => request.path === "/session-mesh/messages")
        ?.body
    ).toMatchObject({
      recipientAgentIds: ["claude:other"],
      workspace: { repository: SESSION_MESH_NO_REPOSITORY },
    });
  });

  it("gives a fixed rejection when the shell's workspace cannot be resolved", async () => {
    const h = createMeshHarness();
    h.resolveWorkspace.mockRejectedValue(new Error("/Users/x: EPERM"));
    const runtime = h.runtime();
    const failure = runtime.handle(
      command("claude", { sessionId: "s1", cwd: "/elsewhere" })
    );
    await expect(failure).rejects.toBeInstanceOf(SessionMeshCommandRejection);
    await expect(failure).rejects.toThrow("git repository");
    await expect(failure).rejects.not.toThrow("EPERM");
  });

  it("posts only the caller's presence and leaves other queued work for the tick", async () => {
    const h = createMeshHarness();
    const runtime = h.runtime();
    await runtime.handle(sessionEvent("SessionStart", "other"));
    await runtime.whenIdle();
    h.requests.length = 0;
    h.state.respond = (request) =>
      request.path === "/session-mesh/presence" &&
      request.body?.agentId === "claude:other"
        ? Promise.reject(new Error("unreachable"))
        : undefined;
    await runtime.handle(
      command("claude", { sessionId: "mine", cwd: meshCwd })
    );
    expect(
      h.requests.filter(isPresencePost).map((request) => request.body?.agentId)
    ).not.toContain("claude:other");
  });

  it("registers a session once when two commands race", async () => {
    const h = createMeshHarness();
    const runtime = h.runtime();
    const identity = { sessionId: "racer", cwd: meshCwd };
    await Promise.all([
      runtime.handle(command("claude", identity)),
      runtime.handle(command("claude", identity)),
    ]);
    expect(h.resolveWorkspace).toHaveBeenCalledTimes(1);
  });
});

describe("Session Mesh command pack no longer requires a pre-existing ID", () => {
  it("tells the agent not to supply a Mesh ID and shows no ID placeholder", () => {
    const h = createMeshHarness();
    installSessionMeshCommandPack({
      skillsDirectory: h.directory,
      execPath: process.execPath,
      handler: "/desktop/session-mesh-hook-handler.js",
      harness: "codex",
    });
    const content = readFileSync(
      path.join(h.directory, "closedloop-session-mesh", "SKILL.md"),
      "utf8"
    );
    expect(content).toContain('{"operation":"list"}');
    expect(content).toContain("native Mesh context block");
    expect(content).not.toContain("REPLACE_WITH_YOUR_CANONICAL_MESH_ID");
    expect(content).not.toContain("canonical Mesh ID from the latest");
    expect(content).not.toContain("also require your agentId");
  });
});

function invokeCommandHandler(
  handler: string,
  harness: string,
  port: string,
  env: Record<string, string>
): Promise<{ code: number | null; stdout: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [handler, "MeshCommand", harness], {
      env: {
        ...process.env,
        CLAUDE_CODE_SESSION_ID: "",
        CODEX_THREAD_ID: "",
        CLAUDE_DASHBOARD_PORT: port,
        ...env,
      },
    });
    let stdout = "";
    child.stdout.on("data", (value) => {
      stdout += value;
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout }));
    child.stdin.end(JSON.stringify({ operation: "list" }));
  });
}

describe("Session Mesh handler against the real listener (ISS-12357)", () => {
  const cases = [
    { harness: "claude", variable: "CLAUDE_CODE_SESSION_ID" },
    { harness: "codex", variable: "CODEX_THREAD_ID" },
  ] as const;
  for (const { harness, variable } of cases) {
    it(`${harness}: reads ${variable} from the shell, registers and lists; a bare payload is refused with the reason`, async () => {
      const h = createMeshHarness();
      const runtime = h.runtime();
      const listener = new AgentHookListener({
        lifecycle: { processEvent: () => true },
        port: 0,
        onSessionMeshHookEvent: (input) => runtime.handle(input),
      });
      await listener.start();
      const handler = path.join(h.directory, "session-mesh-hook-handler.cjs");
      copyFileSync(
        path.resolve("resources/hooks/session-mesh-hook-handler.js"),
        handler
      );
      writeFileSync(path.join(h.directory, "local-token"), meshToken);
      try {
        const port = new URL(listener.getUrl() ?? "").port;
        const refused = await invokeCommandHandler(handler, harness, port, {});
        expect(refused.code).toBe(1);
        expect(JSON.parse(refused.stdout).error).toContain(registeredMessage);
        const listed = await invokeCommandHandler(handler, harness, port, {
          [variable]: "shell-session",
        });
        expect(listed.code).toBe(0);
        expect(JSON.parse(listed.stdout).commandResult).toHaveProperty(
          "agents"
        );
        expect(
          h.requests.some(
            (request) =>
              isPresencePost(request) &&
              request.body?.agentId === `${harness}:shell-session`
          )
        ).toBe(true);
      } finally {
        await listener.stop();
      }
    });
  }
});
