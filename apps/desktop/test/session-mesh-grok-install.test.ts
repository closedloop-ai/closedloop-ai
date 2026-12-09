import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { SessionMeshHarness } from "@repo/api/src/types/session-mesh-harness";
import { SESSION_MESH_HANDLER_FILENAME } from "@repo/api/src/types/session-mesh-local";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SESSION_MESH_IDLE_WAKE_SENTENCE } from "../src/main/session-mesh/session-mesh-command-pack.js";
import {
  type SessionMeshHarnessSupport,
  supportsSessionMeshGrokHooks,
} from "../src/main/session-mesh/session-mesh-harness-support.js";
import {
  installSessionMeshHooks,
  makeSessionMeshClaudeHookEntry,
  SESSION_MESH_GROK_HOOK_TYPES,
  SESSION_MESH_GROK_HOOKS_FILENAME,
} from "../src/main/session-mesh/session-mesh-hook-installer-core.js";
import {
  reconcileSessionMeshHooks,
  reconcileSessionMeshHooksOnBoot,
} from "../src/main/session-mesh/session-mesh-hook-reconcile.js";

const SHIPPED_HOOKS = path.resolve(
  import.meta.dirname,
  "..",
  "resources",
  "hooks"
);
const ENV_KEYS = [
  "CLAUDE_CONFIG_DIR",
  "CLAUDE_HOME",
  "CODEX_HOME",
  "GROK_HOME",
] as const;
const EXEC_PATH = "/Applications/Closedloop.app/Contents/MacOS/Closedloop";
const USER_HOOK = { hooks: [{ type: "command", command: "echo user-hook" }] };

type HookFile = {
  hooks?: Record<
    string,
    Array<{
      matcher?: string;
      hooks: Array<Record<string, unknown> & { command: string }>;
    }>
  >;
};

let root: string;
let grokDir: string;
const savedEnv = new Map<string, string | undefined>();

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "mesh-grok-"));
  grokDir = path.join(root, "grok");
  for (const key of ENV_KEYS) {
    savedEnv.set(key, process.env[key]);
    Reflect.deleteProperty(process.env, key);
  }
  process.env.CLAUDE_CONFIG_DIR = path.join(root, "claude");
  process.env.CODEX_HOME = path.join(root, "codex");
  process.env.GROK_HOME = grokDir;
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

const grokHooksFile = () =>
  path.join(grokDir, "hooks", SESSION_MESH_GROK_HOOKS_FILENAME);
const grokSkill = () =>
  path.join(grokDir, "skills", "closedloop-session-mesh", "SKILL.md");

function install(grok: boolean) {
  return installSessionMeshHooks({
    file: path.join(root, "claude", "settings.json"),
    execPath: EXEC_PATH,
    handler: path.join(root, SESSION_MESH_HANDLER_FILENAME),
    codexConfigFile: path.join(root, "codex", "config.toml"),
    grokHooksFile: grokHooksFile(),
    receiverState: null,
    nativeAsyncSupport: { claude: false, codex: false, grok },
  });
}

function readHooks(): HookFile {
  return JSON.parse(readFileSync(grokHooksFile(), "utf8")) as HookFile;
}

function ours(file: HookFile, hookType: string) {
  return (file.hooks?.[hookType] ?? []).filter((entry) =>
    entry.hooks.some((hook) =>
      hook.command.includes(SESSION_MESH_HANDLER_FILENAME)
    )
  );
}

describe("the Grok version gate", () => {
  it("accepts the verified 1.0.70 baseline and later 1.x releases only", () => {
    expect(supportsSessionMeshGrokHooks("grok 1.0.70 (f50904eaee6c)")).toBe(
      true
    );
    expect(supportsSessionMeshGrokHooks("grok 1.2.0 (abc)\n")).toBe(true);
    expect(supportsSessionMeshGrokHooks("grok 1.0.69 (abc)")).toBe(false);
    expect(supportsSessionMeshGrokHooks("grok 2.0.0 (abc)")).toBe(false);
    expect(supportsSessionMeshGrokHooks("grok version unknown")).toBe(false);
  });
});

describe("Grok hook installation", () => {
  it("writes one foreground entry per event, beside the user's own hooks", () => {
    mkdirSync(path.dirname(grokHooksFile()), { recursive: true });
    writeFileSync(
      grokHooksFile(),
      JSON.stringify({ hooks: { SessionStart: [USER_HOOK] } })
    );
    install(true);
    install(true);
    const file = readHooks();
    expect(file.hooks?.SessionStart[0]).toEqual(USER_HOOK);
    for (const hookType of SESSION_MESH_GROK_HOOK_TYPES) {
      const [entry, ...rest] = ours(file, hookType);
      expect(rest).toEqual([]);
      const [hook] = entry.hooks;
      expect(hook.async).toBeUndefined();
      expect(hook.command).toContain(`${JSON.stringify(hookType)} grok`);
      expect(hook.command).not.toContain(" async");
    }
    expect(ours(file, "PreToolUse")[0].matcher).toBeUndefined();
    const postToolUse = new RegExp(ours(file, "PostToolUse")[0].matcher ?? "");
    const claudePostToolUse = new RegExp(
      String(claudeEntry("PostToolUse").matcher)
    );
    for (const tool of [
      "Bash",
      "mcp__closedloop__update-document",
      "closedloop__update-document",
    ]) {
      expect(postToolUse.test(tool)).toBe(true);
    }
    expect(claudePostToolUse.test("closedloop__update-document")).toBe(false);
    expect(postToolUse.test("closedloop__get-document")).toBe(false);
    expect(ours(file, "SubagentStart")).toHaveLength(1);
    expect(ours(file, "SubagentStop")).toHaveLength(1);
  });

  it("removes only its own entries when Grok is not supported", () => {
    install(true);
    const file = readHooks();
    file.hooks?.SessionStart.push(USER_HOOK);
    writeFileSync(grokHooksFile(), JSON.stringify(file));
    install(false);
    const after = readHooks();
    for (const hookType of SESSION_MESH_GROK_HOOK_TYPES) {
      expect(ours(after, hookType)).toEqual([]);
    }
    expect(after.hooks?.SessionStart).toEqual([USER_HOOK]);
  });
});

describe("Grok reconciliation", () => {
  function shipped() {
    const hooksDir = path.join(root, "shipped");
    mkdirSync(hooksDir, { recursive: true });
    copyFileSync(
      path.join(SHIPPED_HOOKS, SESSION_MESH_HANDLER_FILENAME),
      path.join(hooksDir, SESSION_MESH_HANDLER_FILENAME)
    );
    return {
      userDataPath: path.join(root, "userData"),
      hooksDir,
      execPath: EXEC_PATH,
      receiverState: null,
    };
  }
  function reconcile(support: SessionMeshHarnessSupport) {
    return reconcileSessionMeshHooks({
      ...shipped(),
      log: { info: () => undefined, warn: () => undefined },
      detectHarnessSupport: () => Promise.resolve(support),
    });
  }
  const supported = { claude: false, codex: false, claudeWake: false };

  it("installs the hooks and a Grok skill with no wake promise", async () => {
    await reconcile({ ...supported, grok: true });
    expect(ours(readHooks(), "PreToolUse")).toHaveLength(1);
    const skill = readFileSync(grokSkill(), "utf8");
    expect(skill).toContain(`"MeshCommand" ${SessionMeshHarness.Grok}`);
    for (const sentence of Object.values(SESSION_MESH_IDLE_WAKE_SENTENCE)) {
      expect(skill).not.toContain(sentence);
    }
    expect(skill).not.toContain("--version");
  });

  it("leaves Grok alone when support is unknown, and removes only its own files when unsupported", async () => {
    await reconcile({ ...supported, grok: true });
    await reconcile(supported);
    expect(ours(readHooks(), "PreToolUse")).toHaveLength(1);
    expect(existsSync(grokSkill())).toBe(true);
    await reconcile({ ...supported, grok: false });
    expect(existsSync(grokHooksFile())).toBe(false);
    expect(existsSync(grokSkill())).toBe(false);

    mkdirSync(path.dirname(grokSkill()), { recursive: true });
    writeFileSync(grokSkill(), "my own skill\n");
    await reconcile({ ...supported, grok: false });
    expect(readFileSync(grokSkill(), "utf8")).toBe("my own skill\n");
  });

  it("applies boot reconciles in call order when an earlier detection is slower", async () => {
    let finishSlow: (support: SessionMeshHarnessSupport) => void = () =>
      undefined;
    let slowStarted: () => void = () => undefined;
    const started = new Promise<void>((resolve) => {
      slowStarted = resolve;
    });
    const slow = reconcileSessionMeshHooksOnBoot({
      ...shipped(),
      detectHarnessSupport: () =>
        new Promise((resolve) => {
          finishSlow = resolve;
          slowStarted();
        }),
    });
    const fast = reconcileSessionMeshHooksOnBoot({
      ...shipped(),
      detectHarnessSupport: () => Promise.resolve({ ...supported, grok: true }),
    });
    await started;
    finishSlow({ ...supported, grok: false });
    await Promise.all([slow, fast]);
    expect(ours(readHooks(), "PreToolUse")).toHaveLength(1);
  });
});

function claudeEntry(hookType: string) {
  return makeSessionMeshClaudeHookEntry(
    EXEC_PATH,
    path.join(root, SESSION_MESH_HANDLER_FILENAME),
    hookType
  );
}
