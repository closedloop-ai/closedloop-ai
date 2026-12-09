import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  SESSION_MESH_HANDLER_FILENAME,
  SESSION_MESH_RUNTIME_MARKER,
} from "@repo/api/src/types/session-mesh-local";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  installSessionMeshHooks,
  makeSessionMeshClaudeHookEntry,
} from "../src/main/session-mesh/session-mesh-hook-installer-core.js";
import {
  SESSION_MESH_WAKE_DIRECTORY,
  sessionMeshWakeFile,
} from "../src/main/session-mesh/session-mesh-wake.js";

const CODEX_EVENTS = [
  "SessionStart",
  "PreToolUse",
  "PostToolUse",
  "UserPromptSubmit",
  "Stop",
  "SessionEnd",
  "SubagentStart",
  "SubagentStop",
] as const;
const SHELL_TOOLS =
  "(?:functions\\.)?(?:Bash|shell|exec_command|local_shell|run_terminal_command)";
const SCRIPT_NAME = "closedloop-session-mesh-hook.sh";

type Handler = {
  type: string;
  command: string;
  async?: boolean;
  asyncRewake?: boolean;
  timeout?: number;
};
type Entry = { matcher?: string; hooks: Handler[] };

let root = "";
let savedPort: string | undefined;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "mesh-frozen-hook-"));
  savedPort = process.env.CLAUDE_DASHBOARD_PORT;
});

afterEach(() => {
  if (savedPort === undefined) {
    Reflect.deleteProperty(process.env, "CLAUDE_DASHBOARD_PORT");
  } else {
    process.env.CLAUDE_DASHBOARD_PORT = savedPort;
  }
  rmSync(root, { recursive: true, force: true });
});

const claudeFile = () => path.join(root, "claude", "settings.json");
const codexFile = () => path.join(root, "codex", "hooks.json");
const script = (harness: "claude" | "codex") =>
  path.join(root, harness, "hooks", SCRIPT_NAME);

function desktop(name: string, execPath = `/Applications/${name}.app/node`) {
  return {
    execPath,
    handler: path.join(
      root,
      name,
      "session-mesh",
      SESSION_MESH_HANDLER_FILENAME
    ),
  };
}

function install(
  from: { execPath: string; handler: string },
  support: { claude?: boolean; codex?: boolean; claudeWake?: boolean } = {
    claude: true,
    codex: true,
    claudeWake: true,
  }
) {
  installSessionMeshHooks({
    file: claudeFile(),
    execPath: from.execPath,
    handler: from.handler,
    codexConfigFile: path.join(root, "codex", "config.toml"),
    receiverState: null,
    nativeAsyncSupport: support,
  });
}

function hooksOf(file: string): Record<string, Entry[]> {
  return JSON.parse(readFileSync(file, "utf8")).hooks;
}

function launcher(harness: "claude" | "codex", branch: string): string {
  const file = script(harness);
  return `: '/session-mesh-hook-handler.js'; [ -r '${file}' ] || exit 0; exec /bin/sh '${file}' '${branch}'`;
}

function frozen(
  harness: "claude" | "codex",
  branch: string,
  fields: Omit<Handler, "type" | "command">
): Handler {
  return { type: "command", ...fields, command: launcher(harness, branch) };
}

function expectedCodex(): Record<string, Entry[]> {
  return {
    SessionStart: [
      {
        hooks: [frozen("codex", "SessionStart", { async: true, timeout: 10 })],
      },
    ],
    PreToolUse: [
      {
        hooks: [frozen("codex", "PreToolUse", { async: true, timeout: 10 })],
        matcher: "^(?:functions\\.)?apply_patch$",
      },
    ],
    PostToolUse: [
      {
        hooks: [frozen("codex", "PostToolUse", { async: true, timeout: 1 })],
        matcher: `^${SHELL_TOOLS}$`,
      },
    ],
    UserPromptSubmit: [
      {
        hooks: [
          frozen("codex", "UserPromptSubmit", { async: true, timeout: 10 }),
        ],
      },
    ],
    Stop: [{ hooks: [frozen("codex", "Stop", { async: true, timeout: 1 })] }],
    SessionEnd: [
      { hooks: [frozen("codex", "SessionEnd", { async: false, timeout: 1 })] },
    ],
    SubagentStart: [
      {
        hooks: [frozen("codex", "SubagentStart", { async: true, timeout: 10 })],
      },
    ],
    SubagentStop: [
      {
        hooks: [frozen("codex", "SubagentStop", { async: true, timeout: 1 })],
      },
    ],
  };
}

function expectedClaude(): Record<string, Entry[]> {
  return {
    SessionStart: [
      {
        hooks: [
          frozen("claude", "SessionStart", { async: true, timeout: 10 }),
          frozen("claude", "SessionStart.1", { timeout: 5 }),
        ],
      },
    ],
    PreToolUse: [
      {
        hooks: [frozen("claude", "PreToolUse", { async: true, timeout: 10 })],
        matcher: "^(?:Edit|Write|MultiEdit|SendMessage)$",
      },
    ],
    PostToolUse: [
      {
        hooks: [frozen("claude", "PostToolUse", { async: true, timeout: 1 })],
        matcher: `^(?:${SHELL_TOOLS}|mcp__closedloop__(?:create|update|delete|move|tag|untag|upload)[-_][\\w-]+)$`,
      },
    ],
    UserPromptSubmit: [
      {
        hooks: [
          frozen("claude", "UserPromptSubmit", { async: true, timeout: 10 }),
        ],
      },
    ],
    Stop: [{ hooks: [frozen("claude", "Stop", { async: true, timeout: 1 })] }],
    SessionEnd: [
      {
        hooks: [frozen("claude", "SessionEnd", { async: false, timeout: 1 })],
      },
    ],
    SubagentStart: [
      {
        hooks: [
          frozen("claude", "SubagentStart", { async: true, timeout: 10 }),
        ],
      },
    ],
    SubagentStop: [
      {
        hooks: [frozen("claude", "SubagentStop", { async: true, timeout: 1 })],
      },
    ],
    CwdChanged: [{ hooks: [frozen("claude", "CwdChanged", { timeout: 5 })] }],
    FileChanged: [
      {
        hooks: [
          frozen("claude", "FileChanged", { asyncRewake: true, timeout: 30 }),
        ],
      },
    ],
  };
}

function run(command: string, input: unknown = { session_id: "s1" }) {
  const result = spawnSync("/bin/sh", ["-c", command], {
    input: JSON.stringify(input),
    encoding: "utf8",
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

function installedHandlers(file: string): [string, string][] {
  return Object.entries(hooksOf(file)).flatMap(([hookType, entries]) =>
    (entries[0]?.hooks ?? []).map((hook, index): [string, string] => [
      index === 0 ? hookType : `${hookType}.${index}`,
      hook.command,
    ])
  );
}

function recordingHandler(from: { handler: string }) {
  const ran = path.join(root, "ran");
  mkdirSync(path.dirname(from.handler), { recursive: true });
  writeFileSync(
    from.handler,
    `require("node:fs").writeFileSync(${JSON.stringify(ran)}, JSON.stringify({ argv: process.argv.slice(2), stdin: require("node:fs").readFileSync(0, "utf8") })); process.stderr.write("handled\\n"); process.exitCode = process.argv[2] === "AwaitWake" ? 2 : 0;`
  );
  return ran;
}

function markDesktopRunning(from: { handler: string }) {
  writeFileSync(
    path.join(path.dirname(from.handler), SESSION_MESH_RUNTIME_MARKER),
    `${process.pid}\n`
  );
}

describe("AC-1 the entry is frozen and names one fixed logic file in the harness's own hooks folder", () => {
  it("installs exactly the frozen Codex and Claude entries", () => {
    install(desktop("Closedloop"));

    expect(hooksOf(codexFile())).toEqual(expectedCodex());
    expect(hooksOf(claudeFile())).toEqual(expectedClaude());
  });

  it("keeps every entry byte-for-byte across a different binary, profile and port, and moves the binary and handler into the logic file", () => {
    install(desktop("Closedloop"));
    const entries = [claudeFile(), codexFile()].map((file) =>
      readFileSync(file, "utf8")
    );
    const next = desktop("Profile Two", "/Users/me/Applications/Next.app/node");
    process.env.CLAUDE_DASHBOARD_PORT = "4999";

    install(next);

    expect(
      [claudeFile(), codexFile()].map((file) => readFileSync(file, "utf8"))
    ).toEqual(entries);
    for (const harness of ["claude", "codex"] as const) {
      const logic = readFileSync(script(harness), "utf8");
      expect(logic).toContain(`'${next.execPath}'`);
      expect(logic).toContain(`'${next.handler}'`);
      expect(logic).not.toContain("/Applications/Closedloop.app/node");
    }
  });

  it("writes the logic file into each harness's own hooks folder with a closedloop- prefix", () => {
    install(desktop("Closedloop"));

    expect(existsSync(path.join(root, "claude", "hooks", SCRIPT_NAME))).toBe(
      true
    );
    expect(existsSync(path.join(root, "codex", "hooks", SCRIPT_NAME))).toBe(
      true
    );
  });
});

describe("AC-5 today's entries move to the frozen form once, where they stand", () => {
  it("replaces a legacy entry in its own position, then never writes again", () => {
    const old = desktop("Old");
    const user = { hooks: [{ type: "command", command: "echo mine" }] };
    mkdirSync(path.dirname(codexFile()), { recursive: true });
    writeFileSync(
      codexFile(),
      JSON.stringify({
        hooks: {
          Stop: [
            user,
            makeSessionMeshClaudeHookEntry(
              old.execPath,
              old.handler,
              "Stop",
              "codex"
            ),
            user,
          ],
        },
      })
    );

    install(desktop("Closedloop"), { codex: true });

    expect(hooksOf(codexFile()).Stop).toEqual([
      user,
      expectedCodex().Stop?.[0],
      user,
    ]);
    const migrated = JSON.stringify(
      JSON.parse(readFileSync(codexFile(), "utf8"))
    );
    writeFileSync(codexFile(), migrated);

    install(desktop("Next"), { codex: true });

    expect(readFileSync(codexFile(), "utf8")).toBe(migrated);
  });
});

describe("the entry fails open", () => {
  it.each([["claude"], ["codex"]] as const)(
    "exits 0 with no output from every %s handler when the logic file is missing",
    (harness) => {
      install(desktop("Closedloop"));
      rmSync(script(harness));

      for (const [branch, command] of installedHandlers(fileOf(harness))) {
        expect(run(command), branch).toEqual({
          code: 0,
          stdout: "",
          stderr: "",
        });
      }
    }
  );

  it.each([["claude"], ["codex"]] as const)(
    "exits 0 with no output from every %s handler when Desktop's runtime is up but its handler is gone",
    (harness) => {
      const from = desktop("Closedloop", process.execPath);
      install(from);
      mkdirSync(path.dirname(from.handler), { recursive: true });
      markDesktopRunning(from);

      for (const [branch, command] of installedHandlers(fileOf(harness))) {
        expect(run(command, inputFor(from, branch)), branch).toEqual({
          code: 0,
          stdout: "",
          stderr: "",
        });
      }
    }
  );

  it.each([
    ["claude", false],
    ["claude", true],
    ["codex", false],
    ["codex", true],
  ] as const)(
    "exits 0 with no output from every %s handler when Desktop's binary is gone but its handler and logic file remain (runtime marker alive: %s)",
    (harness, alive) => {
      const from = desktop(
        "Closedloop",
        path.join(root, "deleted.app", "node")
      );
      const ran = recordingHandler(from);
      install(from);
      if (alive) {
        markDesktopRunning(from);
      }

      for (const [branch, command] of installedHandlers(fileOf(harness))) {
        expect(run(command, inputFor(from, branch)), branch).toEqual({
          code: 0,
          stdout: "",
          stderr: "",
        });
      }
      expect(existsSync(ran)).toBe(false);
    }
  );

  it.each([["claude"], ["codex"]] as const)(
    "starts no handler from any %s handler while Desktop is installed but closed, printing what the parent printed",
    (harness) => {
      const from = desktop("Closedloop", process.execPath);
      const ran = recordingHandler(from);
      install(from);
      const closed: Record<string, string> = {
        ...Object.fromEntries(CODEX_EVENTS.map((event) => [event, ""])),
        Stop: "{}",
        SubagentStop: "{}",
        ...(harness === "claude"
          ? {
              "SessionStart.1": watchOutput(from, "SessionStart"),
              CwdChanged: watchOutput(from, "CwdChanged"),
              FileChanged: "",
            }
          : {}),
      };

      const handlers = installedHandlers(fileOf(harness));
      expect(handlers.map(([branch]) => branch).sort()).toEqual(
        Object.keys(closed).sort()
      );
      for (const [branch, command] of handlers) {
        expect(run(command, inputFor(from, branch)), branch).toEqual({
          code: 0,
          stdout: closed[branch],
          stderr: "",
        });
      }
      expect(existsSync(ran)).toBe(false);
    }
  );

  it.each([["claude"], ["codex"]] as const)(
    "runs each installed %s handler's own branch, with today's arguments and input, while Desktop runs",
    (harness) => {
      const from = desktop("Closedloop", process.execPath);
      const ran = recordingHandler(from);
      install(from);
      markDesktopRunning(from);
      const expected =
        harness === "claude" ? claudeRunning(from) : CODEX_RUNNING;

      const handlers = installedHandlers(fileOf(harness));
      expect(handlers.map(([branch]) => branch).sort()).toEqual(
        Object.keys(expected).sort()
      );
      for (const [branch, command] of handlers) {
        rmSync(ran, { force: true });
        const input = inputFor(from, branch);
        const want = expected[branch];
        if (typeof want === "string") {
          expect(run(command, input), branch).toEqual({
            code: 0,
            stdout: want,
            stderr: "",
          });
          expect(existsSync(ran), branch).toBe(false);
          continue;
        }
        expect(run(command, input), branch).toEqual({
          code: want?.[0] === "AwaitWake" ? 2 : 0,
          stdout: "",
          stderr: "handled\n",
        });
        expect(JSON.parse(readFileSync(ran, "utf8")), branch).toEqual({
          argv: want,
          stdin: `${JSON.stringify(input)}${branch === "PostToolUse" || branch === "FileChanged" ? "\n" : ""}`,
        });
      }
    }
  );
});

const CODEX_RUNNING: Record<string, string[] | string> = {
  SessionStart: ["SessionStart", "codex", "async"],
  PreToolUse: ["PreToolUse", "codex", "async"],
  PostToolUse: ["PostToolUse", "codex"],
  UserPromptSubmit: ["UserPromptSubmit", "codex", "async"],
  Stop: ["Stop", "codex"],
  SessionEnd: ["SessionEnd", "codex"],
  SubagentStart: ["SubagentStart", "codex", "async"],
  SubagentStop: ["SubagentStop", "codex"],
};

function claudeRunning(from: {
  handler: string;
}): Record<string, string[] | string> {
  return {
    SessionStart: ["SessionStart", "claude", "async", "wake"],
    "SessionStart.1": watchOutput(from, "SessionStart"),
    PreToolUse: ["PreToolUse", "claude", "async"],
    PostToolUse: ["PostToolUse", "claude"],
    UserPromptSubmit: ["UserPromptSubmit", "claude", "async"],
    Stop: ["Stop", "claude"],
    SessionEnd: ["SessionEnd", "claude"],
    SubagentStart: ["SubagentStart", "claude", "async"],
    SubagentStop: ["SubagentStop", "claude"],
    CwdChanged: watchOutput(from, "CwdChanged"),
    FileChanged: ["AwaitWake", "claude"],
  };
}

function fileOf(harness: "claude" | "codex"): string {
  return harness === "claude" ? claudeFile() : codexFile();
}

function inputFor(from: { handler: string }, branch: string) {
  return branch === "FileChanged"
    ? {
        session_id: "s1",
        hook_event_name: "FileChanged",
        file_path: sessionMeshWakeFile(path.dirname(from.handler), "s1"),
      }
    : { session_id: "s1", hook_event_name: branch.split(".")[0] };
}

function watchOutput(from: { handler: string }, hookEventName: string): string {
  const folder = path.join(
    path.dirname(from.handler),
    SESSION_MESH_WAKE_DIRECTORY
  );
  return `{"hookSpecificOutput":{"hookEventName":"${hookEventName}","watchPaths":["${folder}/s1"]}}`;
}
