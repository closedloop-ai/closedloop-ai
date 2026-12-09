import assert from "node:assert/strict";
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
import { SESSION_MESH_HANDLER_FILENAME } from "@repo/api/src/types/session-mesh-local";
import { afterEach, beforeEach, describe, test } from "vitest";
import { z } from "zod";
import {
  createDaemonSetupSteps,
  createSessionMeshSetupStep,
  resolveSessionMeshHookPaths,
} from "../src/daemon/cli/cli-session-mesh-step.js";
import {
  DAEMON_SETUP_STEPS,
  type SetupStep,
  SetupStepOutcome,
} from "../src/daemon/cli/cli-setup-steps.js";
import { InstanceLockHolderKind } from "../src/main/lifecycle/cross-process-instance-lock.js";
import {
  installSessionMeshHooks,
  isSessionMeshClaudeEntry,
  SESSION_MESH_CLAUDE_HOOK_TYPES,
} from "../src/main/session-mesh/session-mesh-hook-installer-core.js";

const ENV_KEYS = ["CLAUDE_CONFIG_DIR", "CLAUDE_HOME", "CODEX_HOME"] as const;
const HOOKS_DIR = path.resolve(import.meta.dirname, "..", "resources", "hooks");
const REPO_LAUNCHER = path.resolve(
  import.meta.dirname,
  "..",
  "bin",
  "closedloop.mjs"
);
const EXEC_PATH = "/usr/local/bin/node";
const USER_HOOK = {
  hooks: [{ type: "command", command: "echo user-owned" }],
};

let root: string;
let dataDir: string;
let claudeSettings: string;
let codexHooks: string;
const savedEnv = new Map<string, string | undefined>();

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "mesh-setup-"));
  dataDir = path.join(root, "daemon");
  const claudeDir = path.join(root, "claude");
  const codexDir = path.join(root, "codex");
  mkdirSync(claudeDir, { recursive: true });
  mkdirSync(codexDir, { recursive: true });
  for (const key of ENV_KEYS) {
    savedEnv.set(key, process.env[key]);
    Reflect.deleteProperty(process.env, key);
  }
  process.env.CLAUDE_CONFIG_DIR = claudeDir;
  process.env.CODEX_HOME = codexDir;
  claudeSettings = path.join(claudeDir, "settings.json");
  codexHooks = path.join(codexDir, "hooks.json");
  writeFileSync(
    claudeSettings,
    JSON.stringify({ hooks: { SessionStart: [USER_HOOK] } })
  );
  writeFileSync(
    codexHooks,
    JSON.stringify({ hooks: { SessionStart: [USER_HOOK] } })
  );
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

describe("closedloop setup's Session Mesh step (ISS-14073)", () => {
  test("installs both harnesses' hooks, whose logic file runs the daemon's handler, idempotently, beside the user's own", async () => {
    const step = meshStep({ claude: true, codex: true });
    assert.equal(await run(step), SetupStepOutcome.Done);
    const firstClaude = readFileSync(claudeSettings, "utf8");
    const firstCodex = readFileSync(codexHooks, "utf8");

    const handler = path.join(
      dataDir,
      "session-mesh",
      SESSION_MESH_HANDLER_FILENAME
    );
    assert.ok(existsSync(handler));
    assert.ok(existsSync(path.join(dataDir, "session-mesh", "local-token")));
    for (const file of [claudeSettings, codexHooks]) {
      const hooks = hooksOf(file);
      for (const hookType of SESSION_MESH_CLAUDE_HOOK_TYPES) {
        const ours = (hooks[hookType] ?? []).filter(isSessionMeshClaudeEntry);
        assert.equal(ours.length, 1, `${file} ${hookType}`);
      }
      assert.ok(logicOf(file).includes(handler));
      assert.deepEqual(hooks.SessionStart?.[0], USER_HOOK);
    }

    assert.equal(await run(step), SetupStepOutcome.Done);
    assert.equal(readFileSync(claudeSettings, "utf8"), firstClaude);
    assert.equal(readFileSync(codexHooks, "utf8"), firstCodex);
  });

  test("removes its own hooks from an unsupported harness and leaves the user's", async () => {
    assert.equal(
      await run(meshStep({ claude: true, codex: true })),
      SetupStepOutcome.Done
    );
    assert.equal(
      await run(meshStep({ claude: false, codex: true })),
      SetupStepOutcome.Done
    );
    const claude = hooksOf(claudeSettings);
    assert.deepEqual(
      Object.values(claude).flat().filter(isSessionMeshClaudeEntry),
      []
    );
    assert.deepEqual(claude.SessionStart, [USER_HOOK]);
    assert.ok(
      Object.values(hooksOf(codexHooks)).flat().some(isSessionMeshClaudeEntry)
    );
  });

  test("is refused while Desktop holds the instance lock, and writes nothing", async () => {
    const before = readFileSync(claudeSettings, "utf8");
    const errors: string[] = [];
    const step = createSessionMeshSetupStep({
      hooksDir: HOOKS_DIR,
      execPath: EXEC_PATH,
      readLockHolder: () => ({
        kind: InstanceLockHolderKind.Desktop,
        pid: 4242,
        startedAt: new Date(0).toISOString(),
        version: "0.0.0",
      }),
      detectHarnessSupport: () =>
        Promise.resolve({ claude: true, codex: true, claudeWake: true }),
    });
    const outcome = await step.run({
      dataDir,
      out: () => undefined,
      err: (line) => errors.push(line),
    });
    assert.equal(outcome, SetupStepOutcome.Failed);
    assert.equal(errors.length, 1);
    assert.ok(errors[0]?.includes("4242"));
    assert.equal(readFileSync(claudeSettings, "utf8"), before);
    assert.equal(existsSync(path.join(dataDir, "session-mesh")), false);
  });

  test("setup's step list runs the Mesh step, resolving the handler from the launcher", async () => {
    const homebrewPrefix = path.join(root, "brew");
    const stableNode = path.join(homebrewPrefix, "opt", "node", "bin", "node");
    mkdirSync(path.dirname(stableNode), { recursive: true });
    writeFileSync(stableNode, "");
    const steps = createDaemonSetupSteps({
      hooks: resolveSessionMeshHookPaths({
        cliPath: REPO_LAUNCHER,
        execPath: "/opt/homebrew/Cellar/node/24.0.0/bin/node",
        homebrewPrefix,
      }),
      readLockHolder: () => null,
      detectHarnessSupport: () =>
        Promise.resolve({ claude: true, codex: true, claudeWake: true }),
    });
    assert.deepEqual(steps.slice(1), [...DAEMON_SETUP_STEPS]);
    const mesh = steps[0];
    assert.ok(mesh);
    assert.equal(await run(mesh), SetupStepOutcome.Done);
    const ours = (hooksOf(claudeSettings).SessionStart ?? []).filter(
      isSessionMeshClaudeEntry
    );
    assert.equal(ours.length, 1);
    assert.ok(logicOf(claudeSettings).includes(stableNode));
    assert.ok(!logicOf(claudeSettings).includes("Cellar"));
  });

  test("falls back to the running Node when Homebrew has no stable node link", async () => {
    const execPath = "/opt/homebrew/Cellar/node/24.0.0/bin/node";
    const steps = createDaemonSetupSteps({
      hooks: resolveSessionMeshHookPaths({
        cliPath: REPO_LAUNCHER,
        execPath,
        homebrewPrefix: path.join(root, "brew-without-node"),
      }),
      readLockHolder: () => null,
      detectHarnessSupport: () =>
        Promise.resolve({ claude: true, codex: true, claudeWake: true }),
    });
    const mesh = steps[0];
    assert.ok(mesh);
    assert.equal(await run(mesh), SetupStepOutcome.Done);
    const ours = (hooksOf(claudeSettings).SessionStart ?? []).filter(
      isSessionMeshClaudeEntry
    );
    assert.equal(ours.length, 1);
    assert.ok(logicOf(claudeSettings).includes(execPath));
  });

  test("a null receiver state leaves Codex's OTel config untouched, with no warning", () => {
    const codexConfig = path.join(root, "codex", "config.toml");
    writeFileSync(codexConfig, 'model = "x"\n');
    const result = installSessionMeshHooks({
      file: claudeSettings,
      execPath: EXEC_PATH,
      handler: path.join(HOOKS_DIR, SESSION_MESH_HANDLER_FILENAME),
      codexConfigFile: codexConfig,
      receiverState: null,
      nativeAsyncSupport: { claude: true, codex: true },
    });
    assert.deepEqual(result.warnings, []);
    assert.equal(readFileSync(codexConfig, "utf8"), 'model = "x"\n');
  });

  test("fails, saying why, when the handler is not shipped", async () => {
    const errors: string[] = [];
    const step = createSessionMeshSetupStep({
      hooksDir: path.join(root, "missing"),
      execPath: EXEC_PATH,
      readLockHolder: () => null,
      detectHarnessSupport: () =>
        Promise.resolve({ claude: true, codex: true, claudeWake: true }),
    });
    const outcome = await step.run({
      dataDir,
      out: () => undefined,
      err: (line) => errors.push(line),
    });
    assert.equal(outcome, SetupStepOutcome.Failed);
    assert.ok(errors[0]?.includes(SESSION_MESH_HANDLER_FILENAME));
  });
});

function meshStep(support: { claude: boolean; codex: boolean }) {
  return createSessionMeshSetupStep({
    hooksDir: HOOKS_DIR,
    execPath: EXEC_PATH,
    readLockHolder: () => null,
    detectHarnessSupport: () =>
      Promise.resolve({ ...support, claudeWake: support.claude }),
  });
}

function run(step: SetupStep) {
  return step.run({ dataDir, out: () => undefined, err: () => undefined });
}

const SettingsHooksSchema = z.object({
  hooks: z.record(z.string(), z.array(z.unknown())),
});

function logicOf(settingsFile: string): string {
  return readFileSync(
    path.join(
      path.dirname(settingsFile),
      "hooks",
      "closedloop-session-mesh-hook.sh"
    ),
    "utf8"
  );
}

function hooksOf(file: string): Record<string, unknown[]> {
  return SettingsHooksSchema.parse(JSON.parse(readFileSync(file, "utf8")))
    .hooks;
}
