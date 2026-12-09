import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { SESSION_MESH_RUNTIME_MARKER } from "@repo/api/src/types/session-mesh-local";
import { describe, expect, it } from "vitest";
import { supportsSessionMeshIdleWake } from "../src/main/session-mesh/session-mesh-harness-support.js";
import {
  installSessionMeshHooks,
  isSessionMeshClaudeEntry,
  makeSessionMeshClaudeHookEntry,
} from "../src/main/session-mesh/session-mesh-hook-installer-core.js";
import { sessionMeshWakeFile } from "../src/main/session-mesh/session-mesh-wake.js";

type Hook = {
  type: string;
  command: string;
  timeout?: number;
  async?: boolean;
  asyncRewake?: boolean;
};
type Entry = Record<string, unknown>;
type Support = { claude: boolean; codex: boolean; claudeWake?: boolean };

const HANDLER = "/hooks/session-mesh-hook-handler.js";

function hooksOf(entry: Entry | undefined): Hook[] {
  return (entry?.hooks ?? []) as Hook[];
}

function entry(
  hookType: string,
  harness: "claude" | "codex" = "claude",
  wake = true,
  handler = HANDLER,
  execPath = "/app/node"
) {
  return makeSessionMeshClaudeHookEntry(execPath, handler, hookType, harness, {
    wake,
  });
}

function installation() {
  const directory = mkdtempSync(path.join(os.tmpdir(), "mesh-wake-install-"));
  const file = path.join(directory, "settings.json");
  const read = (name: string) =>
    (JSON.parse(readFileSync(path.join(directory, name), "utf8")).hooks ??
      {}) as Record<string, Entry[]>;
  return {
    file,
    install(nativeAsyncSupport: Support) {
      installSessionMeshHooks({
        file,
        execPath: "/app/node",
        handler: HANDLER,
        codexConfigFile: path.join(directory, "codex", "config.toml"),
        receiverState: { status: "stopped" } as never,
        nativeAsyncSupport,
      });
      return read("settings.json");
    },
    codex: () => read(path.join("codex", "hooks.json")),
    codexLogic: () =>
      readFileSync(
        path.join(
          directory,
          "codex",
          "hooks",
          "closedloop-session-mesh-hook.sh"
        ),
        "utf8"
      ),
  };
}

function run(command: string, input: unknown) {
  const result = spawnSync("/bin/sh", ["-c", command], {
    input: JSON.stringify(input),
    encoding: "utf8",
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

const ours = (entries: Entry[] | undefined) =>
  (entries ?? []).filter(isSessionMeshClaudeEntry);

describe("the wake hook entries (ISS-14107)", () => {
  it("adds a second, synchronous hook to Claude's SessionStart entry that names the file to watch, and tells the handler the watch is armed", () => {
    const [reported, watch] = hooksOf(entry("SessionStart"));

    expect(hooksOf(entry("SessionStart"))).toHaveLength(2);
    expect(reported).toMatchObject({ async: true });
    expect(
      reported?.command.endsWith('"SessionStart" claude async wake; fi')
    ).toBe(true);
    expect(watch).toEqual({
      type: "command",
      timeout: 5,
      command: hooksOf(entry("CwdChanged"))[0]?.command.replace(
        "CwdChanged",
        "SessionStart"
      ),
    });
  });

  it("re-names the file to watch on a change of directory, synchronously, with no Node start", () => {
    const [watch, ...rest] = hooksOf(entry("CwdChanged"));

    expect(rest).toEqual([]);
    expect(watch).toMatchObject({ type: "command", timeout: 5 });
    expect(watch).not.toHaveProperty("async");
    expect(watch).not.toHaveProperty("asyncRewake");
    expect(watch?.command).not.toContain("ELECTRON_RUN_AS_NODE");
  });

  it("runs the wake hook on a file change in the background, marked asyncRewake with a short stated timeout and no matcher", () => {
    const changed = entry("FileChanged");

    expect(changed).not.toHaveProperty("matcher");
    expect(hooksOf(changed)).toHaveLength(1);
    expect(hooksOf(changed)[0]).toMatchObject({
      type: "command",
      asyncRewake: true,
      timeout: 30,
    });
    expect(hooksOf(changed)[0]).not.toHaveProperty("async");
    expect(hooksOf(changed)[0]?.command).toContain('"AwaitWake" claude');
  });

  it("leaves Claude's Stop entry with its one hook: no process waits on an idle session", () => {
    expect(hooksOf(entry("Stop"))).toHaveLength(1);
    expect(JSON.stringify(entry("Stop"))).not.toContain("AwaitWake");
  });

  it.each([
    ["Claude without wake support", "claude", false],
    ["Codex", "codex", true],
  ] as const)(
    "adds nothing to the SessionStart entry for %s",
    (_name, harness, wake) => {
      const started = entry("SessionStart", harness, wake);

      expect(hooksOf(started)).toHaveLength(1);
      expect(hooksOf(started)[0]?.command).not.toContain(" wake");
    }
  );

  it("recognises every wake entry as its own, so install replaces it and uninstall removes it", () => {
    for (const hookType of ["SessionStart", "CwdChanged", "FileChanged"]) {
      expect(isSessionMeshClaudeEntry(entry(hookType))).toBe(true);
    }
  });
});

describe("the watch-path hook, run (ISS-14107)", () => {
  const folder = mkdtempSync(path.join(os.tmpdir(), "mesh wake 'paths' "));
  const handler = path.join(folder, "session-mesh-hook-handler.js");
  const command = (hookType: string) =>
    hooksOf(entry(hookType, "claude", true, handler)).at(-1)?.command ?? "";

  it.each(["SessionStart", "CwdChanged"])(
    "prints, for %s, the same file Desktop touches for that session, from a folder whose name has a space and a quote",
    (hookType) => {
      const result = run(command(hookType), {
        session_id: "59817eb1-97f4-4955-847b-4f59e7b69e63",
        cwd: "/repo",
        hook_event_name: hookType,
      });

      expect(result.code).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual({
        hookSpecificOutput: {
          hookEventName: hookType,
          watchPaths: [
            sessionMeshWakeFile(folder, "59817eb1-97f4-4955-847b-4f59e7b69e63"),
          ],
        },
      });
    }
  );

  it.each([
    ["a session ID that could leave the folder", { session_id: "../outside" }],
    ["no session ID", { cwd: "/repo" }],
  ])("prints nothing for %s", (_name, input) => {
    expect(run(command("SessionStart"), input)).toMatchObject({
      code: 0,
      stdout: "",
    });
  });
});

describe("the wake hook command, run (ISS-14107)", () => {
  function arranged(desktopRunning: boolean) {
    const folder = mkdtempSync(path.join(os.tmpdir(), "mesh-wake-cmd-"));
    const handler = path.join(folder, "session-mesh-hook-handler.js");
    const ran = path.join(folder, "ran");
    writeFileSync(
      handler,
      `require("node:fs").writeFileSync(${JSON.stringify(ran)}, [process.argv[2], process.argv[3], require("node:fs").readFileSync(0, "utf8").trim()].join(" ")); process.stderr.write("the notice\\n"); process.exitCode = 2;`
    );
    if (desktopRunning) {
      writeFileSync(
        path.join(folder, SESSION_MESH_RUNTIME_MARKER),
        `${process.pid}\n`
      );
    }
    const [hook] = hooksOf(
      entry("FileChanged", "claude", true, handler, process.execPath)
    );
    const wakeFile = sessionMeshWakeFile(folder, "s1") as string;
    return { command: hook?.command ?? "", ran, wakeFile };
  }
  const changed = (filePath: string) => ({
    session_id: "s1",
    hook_event_name: "FileChanged",
    file_path: filePath,
  });

  it("starts the handler for a change to a wake file, hands it the hook input, and ends with the handler's exit code and text", () => {
    const { command, ran, wakeFile } = arranged(true);

    const result = run(command, changed(wakeFile));

    expect(result).toMatchObject({ code: 2, stderr: "the notice\n" });
    expect(readFileSync(ran, "utf8")).toBe(
      `AwaitWake claude ${JSON.stringify(changed(wakeFile))}`
    );
  });

  it("does not start the handler for a file another hook watches", () => {
    const { command, ran } = arranged(true);

    const result = run(command, changed("/repo/.envrc"));

    expect(result).toMatchObject({ code: 0, stderr: "" });
    expect(existsSync(ran)).toBe(false);
  });

  it("does not start the handler when Desktop is not running", () => {
    const { command, ran, wakeFile } = arranged(false);

    const result = run(command, changed(wakeFile));

    expect(result).toMatchObject({ code: 0, stderr: "" });
    expect(existsSync(ran)).toBe(false);
  });
});

describe("installing the wake hooks (ISS-14107)", () => {
  const WAKE = { claude: true, codex: true, claudeWake: true };
  const NO_WAKE = { claude: true, codex: true };

  it("installs the three entries for a Claude Code that supports waking, and none of them for Codex", () => {
    const target = installation();

    const claude = target.install(WAKE);

    expect(hooksOf(ours(claude.SessionStart)[0])).toHaveLength(2);
    expect(ours(claude.CwdChanged)).toHaveLength(1);
    expect(ours(claude.FileChanged)).toHaveLength(1);
    expect(target.codex()).not.toHaveProperty("CwdChanged");
    expect(target.codex()).not.toHaveProperty("FileChanged");
    expect(hooksOf(ours(target.codex().SessionStart)[0])).toHaveLength(1);
    expect(target.codexLogic()).toContain('"SessionStart" codex async');
    expect(target.codexLogic()).not.toContain("AwaitWake");
  });

  it("installs none of them for a Claude Code that does not support waking", () => {
    const claude = installation().install(NO_WAKE);

    expect(claude).not.toHaveProperty("CwdChanged");
    expect(claude).not.toHaveProperty("FileChanged");
    expect(hooksOf(ours(claude.SessionStart)[0])).toHaveLength(1);
  });

  it("is idempotent: installing again leaves one entry of ours per event", () => {
    const target = installation();
    target.install(WAKE);

    const claude = target.install(WAKE);

    for (const hookType of [
      "SessionStart",
      "CwdChanged",
      "FileChanged",
      "Stop",
    ]) {
      expect(ours(claude[hookType])).toHaveLength(1);
    }
  });

  it("upgrades an install that carried the earlier Stop watcher: the watcher is removed and the three entries added", () => {
    const target = installation();
    const before = target.install(NO_WAKE);
    const stop = ours(before.Stop)[0] as { hooks: Hook[] };
    stop.hooks.push({
      type: "command",
      asyncRewake: true,
      timeout: 86_400,
      command: `exec env ELECTRON_RUN_AS_NODE=1 '/app/node' '${HANDLER}' "AwaitWake" claude`,
    });
    mkdirSync(path.dirname(target.file), { recursive: true });
    writeFileSync(target.file, JSON.stringify({ hooks: before }));

    const claude = target.install(WAKE);

    expect(hooksOf(ours(claude.Stop)[0])).toHaveLength(1);
    expect(JSON.stringify(claude.Stop)).not.toContain("AwaitWake");
    expect(ours(claude.FileChanged)).toHaveLength(1);
  });

  it("removes the wake entries, and nobody else's, when wake support goes away or Mesh hooks are uninstalled", () => {
    const target = installation();
    const theirs = { hooks: [{ type: "command", command: "direnv reload" }] };
    writeFileSync(
      target.file,
      JSON.stringify({ hooks: { CwdChanged: [theirs], FileChanged: [theirs] } })
    );
    target.install(WAKE);

    const downgraded = target.install(NO_WAKE);
    const uninstalled = target.install({ claude: false, codex: false });

    expect(downgraded.CwdChanged).toEqual([theirs]);
    expect(downgraded.FileChanged).toEqual([theirs]);
    expect(hooksOf(ours(downgraded.SessionStart)[0])).toHaveLength(1);
    expect(uninstalled).toEqual({
      CwdChanged: [theirs],
      FileChanged: [theirs],
    });
  });
});

describe("supportsSessionMeshIdleWake", () => {
  it.each([
    ["2.1.319 (Claude Code)", true],
    ["2.1.323 (Claude Code)", true],
    ["2.2.0 (Claude Code)", true],
    ["2.1.318 (Claude Code)", false],
    ["2.1.267 (Claude Code)", false],
    ["3.0.0 (Claude Code)", false],
    ["unknown", false],
  ])("for Claude Code %s is %s", (version, expected) => {
    expect(supportsSessionMeshIdleWake(version)).toBe(expected);
  });
});
