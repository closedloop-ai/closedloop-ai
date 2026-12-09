import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { makeSessionMeshHookCommand } from "../src/main/session-mesh/session-mesh-hook-installer-core.js";
import { SessionMeshRuntimeMarker } from "../src/main/session-mesh/session-mesh-runtime-marker.js";
import { sessionMeshShellCommandActs } from "../src/main/session-mesh/session-mesh-work-evidence.js";

const INVOKED = /^invoked:/;

function liveHook(harness: "claude" | "codex" = "claude") {
  const directory = mkdtempSync(path.join(os.tmpdir(), "mesh-prefilter-"));
  const handler = path.join(directory, "session-mesh-hook-handler.js");
  writeFileSync(
    handler,
    "let s='';process.stdin.on('data',c=>s+=c).on('end',()=>process.stdout.write('invoked:'+s));"
  );
  new SessionMeshRuntimeMarker(directory, () => undefined).refresh(
    "org-a:user-a:device-a"
  );
  const command = makeSessionMeshHookCommand(
    process.execPath,
    handler,
    "PostToolUse",
    harness
  );
  return (payload: Record<string, unknown>) =>
    spawnSync("/bin/sh", ["-c", command], {
      encoding: "utf8",
      input: JSON.stringify(payload),
    }).stdout;
}

const bash = (command: string) => ({
  tool_name: "Bash",
  tool_input: { command },
  tool_response: { stdout: "", stderr: "" },
});

describe("Session Mesh PostToolUse hook pre-filter", () => {
  it("does not start the handler for a shell command that cannot be work", () => {
    const run = liveHook();
    for (const command of ["ls -la", "rg PR-9338", "pnpm test", "git status"]) {
      expect(run(bash(command))).toBe("");
    }
  });

  it("hands the handler every command the runtime could read as work, payload intact", () => {
    const run = liveHook();
    const commands = [
      "gh pr review 42 -a",
      "gh\tpr review 42 -a",
      "GH PR REVIEW 42 -a",
      "cd x &&\ngh pr comment 42 -b hi",
      "gh api -X POST repos/{owner}/{repo}/pulls/42/reviews",
      "git -C ../wt checkout -b fix/iss-7-x",
      "git -C ../wt commit -m wip",
      "git push",
      "curl -X PATCH https://api.closedloop.ai/documents/ISS-7",
    ];
    for (const command of commands) {
      expect(sessionMeshShellCommandActs(command)).toBe(true);
      const payload = bash(command);
      expect(run(payload)).toBe(`invoked:${JSON.stringify(payload)}\n`);
    }
  });

  it("passes a non-shell tool and a Codex shell tool through to the runtime's own decision", () => {
    const run = liveHook("codex");
    expect(
      run({ tool_name: "mcp__closedloop__update-document", tool_input: {} })
    ).toMatch(INVOKED);
    expect(
      run({
        tool_name: "functions.exec_command",
        tool_input: { cmd: "gh pr review 42 -a" },
      })
    ).toMatch(INVOKED);
    expect(
      run({
        tool_name: "shell",
        tool_input: { command: ["gh", "pr", "review", "42", "--approve"] },
      })
    ).toMatch(INVOKED);
    expect(
      run({ tool_name: "functions.exec_command", tool_input: { cmd: "ls" } })
    ).toBe("");
  });
});
