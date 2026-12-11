import { spawnSync } from "node:child_process";
import {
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
import { createSessionMeshSetupStep } from "../src/daemon/cli/cli-session-mesh-step.js";
import { SetupStepOutcome } from "../src/daemon/cli/cli-setup-steps.js";
import { installSessionMeshHooks } from "../src/main/session-mesh/session-mesh-hook-installer-core.js";
import { reconcileSessionMeshHooks } from "../src/main/session-mesh/session-mesh-hook-reconcile.js";

const ENV_KEYS = [
  "CLAUDE_CONFIG_DIR",
  "CLAUDE_HOME",
  "CODEX_HOME",
  "GROK_HOME",
] as const;
const HOOKS_DIR = path.resolve(import.meta.dirname, "..", "resources", "hooks");
const SCRIPT_NAME = "closedloop-session-mesh-hook.sh";
const HOSTILE_DIR = "it's a $HOME `id` dir";
const SUPPORT = { claude: true, codex: true, claudeWake: true };

type Entry = { hooks: { command: string }[] };

let root = "";
const savedEnv = new Map<string, string | undefined>();

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "mesh-frozen-writers-"));
  for (const key of ENV_KEYS) {
    savedEnv.set(key, process.env[key]);
    Reflect.deleteProperty(process.env, key);
  }
  process.env.GROK_HOME = path.join(root, "grok");
});

afterEach(() => {
  for (const [key, value] of savedEnv) {
    if (value === undefined) {
      Reflect.deleteProperty(process.env, key);
    } else {
      process.env[key] = value;
    }
  }
  savedEnv.clear();
  rmSync(root, { recursive: true, force: true });
});

function hooksOf(file: string): Record<string, Entry[]> {
  return JSON.parse(readFileSync(file, "utf8")).hooks;
}

function commandsOf(file: string): string[] {
  return Object.values(hooksOf(file)).flatMap((entries) =>
    entries.flatMap((entry) => entry.hooks.map((hook) => hook.command))
  );
}

function run(command: string, input: unknown = { session_id: "s1" }) {
  const result = spawnSync("/bin/sh", ["-c", command], {
    input: JSON.stringify(input),
    encoding: "utf8",
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe("the frozen command quotes any home path", () => {
  const home = () => path.join(root, HOSTILE_DIR);
  const claudeFile = () => path.join(home(), "claude", "settings.json");
  const codexFile = () => path.join(home(), "codex", "hooks.json");
  const handler = () =>
    path.join(home(), "profile", "session-mesh", SESSION_MESH_HANDLER_FILENAME);

  function install() {
    installSessionMeshHooks({
      file: claudeFile(),
      execPath: process.execPath,
      handler: handler(),
      codexConfigFile: path.join(home(), "codex", "config.toml"),
      receiverState: null,
      nativeAsyncSupport: SUPPORT,
    });
  }

  it("names the logic file under a home with spaces, an apostrophe, $ and backticks, quoted literally", () => {
    install();
    const escaped = path
      .join(home(), "codex", "hooks", SCRIPT_NAME)
      .replaceAll("'", "'\\''");

    expect(hooksOf(codexFile()).Stop?.[0]?.hooks[0]?.command).toBe(
      `: '/session-mesh-hook-handler.js'; [ -r '${escaped}' ] || exit 0; exec /bin/sh '${escaped}' 'Stop'`
    );
  });

  it("exits 0 with no output from every entry under that home when the logic file is missing", () => {
    install();
    for (const harness of ["claude", "codex"]) {
      rmSync(path.join(home(), harness, "hooks", SCRIPT_NAME));
    }

    for (const command of [
      ...commandsOf(claudeFile()),
      ...commandsOf(codexFile()),
    ]) {
      expect(run(command)).toEqual({ code: 0, stdout: "", stderr: "" });
    }
  });

  it("runs the handler under that home with today's arguments while Desktop runs", () => {
    const ran = path.join(root, "ran.json");
    mkdirSync(path.dirname(handler()), { recursive: true });
    writeFileSync(
      handler(),
      `require("node:fs").writeFileSync(${JSON.stringify(ran)}, JSON.stringify(process.argv.slice(2)));`
    );
    writeFileSync(
      path.join(path.dirname(handler()), SESSION_MESH_RUNTIME_MARKER),
      `${process.pid}\n`
    );
    install();

    const command = hooksOf(codexFile()).SessionStart?.[0]?.hooks[0]?.command;
    expect(run(command ?? "")).toEqual({ code: 0, stdout: "", stderr: "" });
    expect(JSON.parse(readFileSync(ran, "utf8"))).toEqual([
      "SessionStart",
      "codex",
      "async",
    ]);
  });
});

describe("Desktop's reconcile and the daemon's setup step write the same frozen entries", () => {
  const claudeDir = () => path.join(root, "home", ".claude");
  const codexDir = () => path.join(root, "home", ".codex");
  const files = () => [
    path.join(claudeDir(), "settings.json"),
    path.join(codexDir(), "hooks.json"),
  ];

  async function desktopWriter() {
    await reconcileSessionMeshHooks({
      userDataPath: path.join(root, "Closedloop"),
      hooksDir: HOOKS_DIR,
      execPath: "/Applications/Closedloop.app/Contents/MacOS/Closedloop",
      receiverState: null,
      log: { info: () => undefined, warn: () => undefined },
      detectHarnessSupport: () => Promise.resolve(SUPPORT),
    });
  }

  async function daemonWriter() {
    const step = createSessionMeshSetupStep({
      hooksDir: HOOKS_DIR,
      execPath: "/opt/homebrew/opt/node/bin/node",
      readLockHolder: () => null,
      detectHarnessSupport: () => Promise.resolve(SUPPORT),
    });
    return await step.run({
      dataDir: path.join(root, "daemon"),
      out: () => undefined,
      err: () => undefined,
    });
  }

  function snapshot(): string[] {
    const bytes = files().map((file) => readFileSync(file, "utf8"));
    for (const file of files()) {
      rmSync(file);
    }
    return bytes;
  }

  it("writes byte-identical entries for the same home, with or without a trailing slash on it", async () => {
    process.env.CLAUDE_CONFIG_DIR = claudeDir();
    process.env.CODEX_HOME = codexDir();
    await desktopWriter();
    const desktop = snapshot();

    process.env.CLAUDE_CONFIG_DIR = `${claudeDir()}/`;
    process.env.CODEX_HOME = `${codexDir()}/`;
    expect(await daemonWriter()).toBe(SetupStepOutcome.Done);

    expect(snapshot()).toEqual(desktop);
  });

  it("leaves the entries untouched when the other writer reconciles, and its logic file wins", async () => {
    process.env.CLAUDE_CONFIG_DIR = claudeDir();
    process.env.CODEX_HOME = codexDir();
    await desktopWriter();
    const before = files().map((file) => readFileSync(file, "utf8"));

    expect(await daemonWriter()).toBe(SetupStepOutcome.Done);

    expect(files().map((file) => readFileSync(file, "utf8"))).toEqual(before);
    const logic = readFileSync(
      path.join(codexDir(), "hooks", SCRIPT_NAME),
      "utf8"
    );
    expect(logic).toContain("/opt/homebrew/opt/node/bin/node");
    expect(logic).toContain(path.join(root, "daemon"));
    expect(logic).not.toContain("/Applications/Closedloop.app");
  });
});
