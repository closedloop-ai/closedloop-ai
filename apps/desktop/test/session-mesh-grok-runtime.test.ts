import { spawn } from "node:child_process";
import { copyFileSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { SessionMeshHarness } from "@repo/api/src/types/session-mesh-harness";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AgentHookListener } from "../src/main/agent-monitor/agent-monitor-listener.js";
import { publishDesktopMainFeatureFlagAssignmentStore } from "../src/main/auth/desktop-feature-flag-assignment.js";
import type { SessionMeshHookEvent } from "../src/main/session-mesh/session-mesh-hook-contract.js";
import { messageKind } from "../src/main/session-mesh/session-mesh-hook-event-fields.js";
import {
  isSessionMeshIdleToolEvent,
  sessionMeshToolWork,
} from "../src/main/session-mesh/session-mesh-tool-work.js";
import { enableGrokSessionCollection } from "./grok-session-fixtures.js";
import {
  createMeshHarness,
  disposeMeshHarnesses,
  isPresencePost,
  meshCwd,
  meshDelivery,
  meshEvent,
} from "./session-mesh-runtime-cov-iss11283-harness.js";

const GROK = SessionMeshHarness.Grok;
const REPOSITORY = "github.com/closedloop-ai/closedloop-ai";
const messageId = "5e1f0c2a-0000-4000-8000-000000013911";
const summary = "peer request for the grok session";

const listeners: AgentHookListener[] = [];

beforeEach(enableGrokSessionCollection);

afterEach(async () => {
  disposeMeshHarnesses();
  publishDesktopMainFeatureFlagAssignmentStore(null);
  await Promise.all(listeners.splice(0).map((listener) => listener.stop()));
});

function grokEvent(
  hookType: string,
  extra: Record<string, unknown> = {}
): SessionMeshHookEvent {
  return meshEvent(
    hookType,
    { session_id: "session-1", cwd: meshCwd, ...extra },
    GROK
  );
}

function grokShell(command: string, response: Record<string, unknown>) {
  return grokEvent("PostToolUse", {
    tool_name: "run_terminal_command",
    tool_use_id: `call-${command.length}`,
    tool_input: { command },
    tool_response: response,
  });
}

describe("a Grok session in the runtime", () => {
  it("registers under its own harness and takes context only where Grok shows it", async () => {
    const h = createMeshHarness();
    h.state.inboxFor = (agentId) =>
      agentId === "grok:session-1"
        ? [meshDelivery({ id: messageId, recipientAgentId: agentId, summary })]
        : [];
    const runtime = h.runtime();
    expect(await runtime.handle(grokEvent("SessionStart"))).toEqual({});
    await runtime.whenIdle();
    const presence = h.requests.find(isPresencePost)?.body;
    expect(presence).toMatchObject({
      agentId: "grok:session-1",
      harness: GROK,
    });

    const prompt = await runtime.handle(
      grokEvent("UserPromptSubmit", { prompt: "carry on" })
    );
    expect(prompt.additionalContext).toBeUndefined();
    await runtime.whenIdle();

    const edit = await runtime.handle(
      grokEvent("PreToolUse", {
        tool_name: "search_replace",
        tool_use_id: "call-edit",
        tool_input: { file_path: path.join(meshCwd, "a.ts") },
      })
    );
    expect(edit.additionalContext).toContain(summary);
  });
});

describe("Grok tool events", () => {
  it("claims a file a Grok edit tool names", () => {
    const file = path.join(meshCwd, "a.ts");
    for (const toolName of ["search_replace", "write", "hashline_edit"]) {
      expect(
        messageKind(grokEvent("PreToolUse", { tool_name: toolName }), file)
      ).toBe("claim");
    }
    expect(
      messageKind(grokEvent("PreToolUse", { tool_name: "read_file" }), file)
    ).toBeNull();
  });

  it("counts a shell command as work only when it exited zero", () => {
    const command = "gh pr comment 42 -b hi";
    const ran = grokShell(command, {
      exit_code: 0,
      timed_out: false,
      signal: null,
    });
    expect(isSessionMeshIdleToolEvent(ran)).toBe(false);
    expect(sessionMeshToolWork(ran, REPOSITORY, {})?.length).toBeGreaterThan(0);
    for (const response of [
      { exit_code: 1, timed_out: false, signal: null },
      { exit_code: 0, timed_out: true, signal: null },
      { output_for_prompt: "exit: 0" },
    ]) {
      const failed = grokShell(command, response);
      expect(isSessionMeshIdleToolEvent(failed)).toBe(true);
      expect(sessionMeshToolWork(failed, REPOSITORY, {})).toEqual([]);
    }
  });
});

describe("the shipped handler on a Grok hook", () => {
  async function run(
    harness: string,
    hookType: string,
    data: Record<string, unknown>,
    env: Record<string, string> = {}
  ) {
    const events: SessionMeshHookEvent[] = [];
    const listener = new AgentHookListener({
      lifecycle: { processEvent: () => true },
      port: 0,
      onSessionMeshHookEvent: (event) => {
        events.push(event);
        return hookType === "MeshCommand" ? { commandResult: {} } : {};
      },
    });
    listeners.push(listener);
    await listener.start();
    const directory = mkdtempSync(path.join(os.tmpdir(), "mesh-grok-hook-"));
    const handler = path.join(directory, "hook.cjs");
    copyFileSync(
      path.resolve("resources/hooks/session-mesh-hook-handler.js"),
      handler
    );
    writeFileSync(path.join(directory, "local-token"), "a".repeat(64));
    const childEnv: NodeJS.ProcessEnv = {
      ...process.env,
      ...env,
      CLAUDE_DASHBOARD_PORT: new URL(listener.getUrl() ?? "").port,
    };
    for (const key of ["GROK_HOOK_EVENT", "GROK_SESSION_ID"]) {
      if (!(key in env)) {
        Reflect.deleteProperty(childEnv, key);
      }
    }
    const code = await new Promise<number | null>((resolve, reject) => {
      const child = spawn(process.execPath, [handler, hookType, harness], {
        env: childEnv,
      });
      child.once("error", reject);
      child.once("close", resolve);
      child.stdin.end(JSON.stringify(data));
    });
    return { code, events };
  }

  it("reports a Grok lifecycle event on the Grok route", async () => {
    const { events } = await run(GROK, "SessionStart", {
      session_id: "grok-1",
      cwd: meshCwd,
    });
    expect(
      events.map(({ harness, hookType }) => ({ harness, hookType }))
    ).toEqual([{ harness: GROK, hookType: "SessionStart" }]);
  });

  it("names the Grok session from GROK_SESSION_ID on a Mesh command", async () => {
    const { events } = await run(
      GROK,
      "MeshCommand",
      { operation: "list" },
      { GROK_SESSION_ID: "grok-1", CLAUDE_CODE_SESSION_ID: "claude-parent" }
    );
    expect(events[0]?.data).toMatchObject({
      agentId: "grok:grok-1",
      sessionId: "grok-1",
    });
  });

  it("reports a Grok subagent's event, and drops a Claude entry Grok replays", async () => {
    const subagent = await run(GROK, "PreToolUse", {
      session_id: "child-1",
      subagentType: "general-purpose",
    });
    const replayed = await run(
      "claude",
      "SessionStart",
      { session_id: "grok-1" },
      { GROK_HOOK_EVENT: "session_start" }
    );
    expect(subagent.events.map(({ hookType }) => hookType)).toEqual([
      "PreToolUse",
    ]);
    expect(replayed.events).toEqual([]);
    expect([subagent.code, replayed.code]).toEqual([0, 0]);
  });
});
