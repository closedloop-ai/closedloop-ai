import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, test } from "vitest";
import { getClaudeDesktopSessionsDir } from "../src/main/collectors/claude/claude-desktop-origin.js";
import { getClaudeHome } from "../src/main/collectors/claude/claude-home.js";
import { getCodexHome } from "../src/main/collectors/codex/codex-home.js";
import {
  getCopilotCliHome,
  getVscodeWorkspaceStorageDir,
} from "../src/main/collectors/copilot/copilot-home.js";
import { getCursorHome } from "../src/main/collectors/cursor/cursor-home.js";
import {
  getOpenCodeConfigHome,
  getOpenCodeHome,
} from "../src/main/collectors/opencode/opencode-home.js";
import { getGrokHome } from "../src/main/util/grok-home-paths.js";
import { launchAuthenticatedDesktopApp } from "./e2e/helpers/authenticated-desktop-app.js";
import {
  type ElectronLauncher,
  launchDesktopApp,
  launchGuardedElectronApp,
} from "./e2e/helpers/desktop-app.js";
import {
  HARNESS_HOME_ENV_KEYS,
  isolatedHarnessHomes,
} from "./helpers/isolated-harness-homes.js";
import { COLLECTOR_HOME_ENV } from "./perf/helpers/perf-run.js";

const HOME_RESOLVERS: Record<string, () => string> = {
  CLAUDE_HOME: getClaudeHome,
  CLAUDE_DESKTOP_SESSIONS_HOME: () => getClaudeDesktopSessionsDir() ?? "",
  CODEX_HOME: getCodexHome,
  CURSOR_HOME: getCursorHome,
  COPILOT_HOME: getCopilotCliHome,
  COPILOT_VSCODE_STORAGE_DIR: getVscodeWorkspaceStorageDir,
  OPENCODE_DATA_DIR: getOpenCodeHome,
  OPENCODE_CONFIG_DIR: getOpenCodeConfigHome,
  GROK_HOME: getGrokHome,
};

const LOWER_PRECEDENCE_KEYS = [
  "OPENCODE_CONFIG",
  "XDG_CONFIG_HOME",
  "APPDATA",
] as const;

const tempRoots: string[] = [];

afterAll(() => {
  for (const root of tempRoots) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function makeRoot(prefix: string): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempRoots.push(root);
  return root;
}

function capturingLauncher(
  captured: Record<string, string | undefined>[]
): ElectronLauncher {
  return (launchOptions) => {
    captured.push({ ...launchOptions?.env });
    return Promise.reject(new Error("captured; no Electron was spawned"));
  };
}

function onlyEnv(
  captured: Record<string, string | undefined>[]
): Record<string, string | undefined> {
  const [env] = captured;
  if (captured.length !== 1 || !env) {
    throw new Error(
      `the injected launcher should have been reached exactly once, saw ${captured.length}`
    );
  }
  return env;
}

function resolveUnder(
  env: Record<string, string | undefined>
): Record<string, string> {
  const keys = [...HARNESS_HOME_ENV_KEYS, ...LOWER_PRECEDENCE_KEYS];
  const previous = new Map<string, string | undefined>(
    keys.map((key) => [key, process.env[key]])
  );
  const restore = (): void => {
    for (const [key, value] of previous) {
      if (value === undefined) {
        Reflect.deleteProperty(process.env, key);
      } else {
        process.env[key] = value;
      }
    }
  };
  try {
    for (const key of keys) {
      const value = env[key];
      if (value === undefined) {
        Reflect.deleteProperty(process.env, key);
      } else {
        process.env[key] = value;
      }
    }
    for (const key of LOWER_PRECEDENCE_KEYS) {
      Reflect.deleteProperty(process.env, key);
    }
    const resolved: Record<string, string> = {};
    for (const [key, resolve] of Object.entries(HOME_RESOLVERS)) {
      resolved[key] = resolve();
    }
    return resolved;
  } finally {
    restore();
  }
}

function leakingHomes(env: Record<string, string | undefined>): string[] {
  const home = os.homedir();
  return Object.entries(resolveUnder(env))
    .filter(([, dir]) => dir.startsWith(home))
    .map(([key]) => key);
}

describe("desktop e2e launchers isolate collector homes by default (ISS-7731)", () => {
  test("the resolver table covers exactly the canonical variable set", () => {
    assert.deepEqual(
      Object.keys(HOME_RESOLVERS).sort(),
      [...HARNESS_HOME_ENV_KEYS].sort(),
      "the resolver table and the canonical isolation set disagree, so one of them is not covering a shipped collector"
    );
  });

  test("the perf harness's own collector-home map covers the same variable set", () => {
    assert.deepEqual(
      Object.keys(COLLECTOR_HOME_ENV).sort(),
      [...HARNESS_HOME_ENV_KEYS].sort(),
      "the perf harness and the canonical isolation set disagree: one of them is missing a collector"
    );
  });

  test("a launch that says NOTHING about collector homes leaves none of them under the operator's home", async () => {
    const captured: Record<string, string | undefined>[] = [];
    await assert.rejects(() =>
      launchDesktopApp({
        userDataPrefix: "iss-7731-default-",
        launchElectron: capturingLauncher(captured),
      })
    );

    assert.deepEqual(
      leakingHomes(onlyEnv(captured)),
      [],
      "a default launch resolved a collector home under the operator's real home directory — the boot collectors would ingest their real agent history"
    );
  });

  test("the ambient control: dropping ONE variable puts exactly that resolver back under the operator's home", async () => {
    const captured: Record<string, string | undefined>[] = [];
    await assert.rejects(() =>
      launchDesktopApp({
        userDataPrefix: "iss-7731-ambient-",
        launchElectron: capturingLauncher(captured),
      })
    );

    const dropped = "OPENCODE_DATA_DIR";
    const ambient = { ...onlyEnv(captured), [dropped]: undefined };

    assert.deepEqual(
      leakingHomes(ambient),
      [dropped],
      "removing a collector-home variable did NOT send its resolver under the operator's home — the resolver ignores its environment, so the default-isolation case above proves nothing"
    );
  });

  test("an inherited real home in the operator's own environment is overridden, not adopted", async () => {
    const inherited = path.join(os.homedir(), ".claude-iss7731-synthetic");
    const previous = process.env.CLAUDE_HOME;
    const captured: Record<string, string | undefined>[] = [];
    try {
      process.env.CLAUDE_HOME = inherited;
      await assert.rejects(() =>
        launchDesktopApp({
          userDataPrefix: "iss-7731-inherited-",
          launchElectron: capturingLauncher(captured),
        })
      );
    } finally {
      if (previous === undefined) {
        Reflect.deleteProperty(process.env, "CLAUDE_HOME");
      } else {
        process.env.CLAUDE_HOME = previous;
      }
    }

    const env = onlyEnv(captured);
    assert.notEqual(
      env.CLAUDE_HOME,
      inherited,
      "the launch adopted the collector home exported in the operator's own environment — a real local Claude history would be ingested"
    );
    assert.deepEqual(
      leakingHomes(env),
      [],
      "an inherited collector home survived into the launch environment"
    );
  });

  test("a deliberately seeded home is honored, and the other six stay isolated", async () => {
    const seededCorpus = makeRoot("iss-7731-seeded-corpus-");
    const specRoot = makeRoot("iss-7731-spec-homes-");
    const captured: Record<string, string | undefined>[] = [];

    await assert.rejects(() =>
      launchDesktopApp({
        userDataPrefix: "iss-7731-seeded-",
        env: { ...isolatedHarnessHomes(specRoot), CLAUDE_HOME: seededCorpus },
        launchElectron: capturingLauncher(captured),
      })
    );

    const env = onlyEnv(captured);
    assert.equal(
      resolveUnder(env).CLAUDE_HOME,
      seededCorpus,
      "the default isolation clobbered a spec's seeded corpus — a spec that seeds a harness home would silently assert against an empty one"
    );
    assert.deepEqual(
      leakingHomes(env),
      [],
      "overriding one home left another ambient"
    );
  });

  test("the authenticated launcher isolates by default too", async () => {
    const userDataDir = makeRoot("iss-7731-auth-udd-");
    const captured: Record<string, string | undefined>[] = [];

    await assert.rejects(() =>
      launchAuthenticatedDesktopApp({
        userDataDir,
        launchElectron: capturingLauncher(captured),
      })
    );

    assert.deepEqual(
      leakingHomes(onlyEnv(captured)),
      [],
      "the authenticated launcher resolved a collector home under the operator's real home directory"
    );
  });

  test("the authenticated launcher also overrides an inherited real home rather than adopting it", async () => {
    const inherited = path.join(os.homedir(), ".claude-iss7731-synthetic-auth");
    const userDataDir = makeRoot("iss-7731-auth-inherited-udd-");
    const previous = process.env.CLAUDE_HOME;
    const captured: Record<string, string | undefined>[] = [];
    try {
      process.env.CLAUDE_HOME = inherited;
      await assert.rejects(() =>
        launchAuthenticatedDesktopApp({
          userDataDir,
          launchElectron: capturingLauncher(captured),
        })
      );
    } finally {
      if (previous === undefined) {
        Reflect.deleteProperty(process.env, "CLAUDE_HOME");
      } else {
        process.env.CLAUDE_HOME = previous;
      }
    }

    const env = onlyEnv(captured);
    assert.notEqual(
      env.CLAUDE_HOME,
      inherited,
      "the authenticated launch adopted the collector home exported in the operator's own environment"
    );
    assert.deepEqual(
      leakingHomes(env),
      [],
      "an inherited collector home survived into the authenticated launch environment"
    );
  });

  test("the choke point backstops a caller that reaches it directly with an unpinned home", async () => {
    const callerRoot = makeRoot("iss-7731-backstop-");
    const captured: Record<string, string | undefined>[] = [];
    const dropped = "COPILOT_VSCODE_STORAGE_DIR";
    const pinned = isolatedHarnessHomes(callerRoot);
    const withOneAmbient = { ...pinned };
    Reflect.deleteProperty(withOneAmbient, dropped);

    assert.deepEqual(
      leakingHomes(withOneAmbient),
      [dropped],
      "the unpinned-home fixture does not actually leak, so the backstop is untested"
    );

    await assert.rejects(() =>
      launchGuardedElectronApp({
        args: [],
        env: withOneAmbient,
        launchElectron: capturingLauncher(captured),
      })
    );

    const env = onlyEnv(captured);
    assert.deepEqual(
      leakingHomes(env),
      [],
      "a caller reaching the choke point directly with an unpinned home was allowed to launch against the operator's real history"
    );
    assert.equal(
      env.CLAUDE_HOME,
      pinned.CLAUDE_HOME,
      "the backstop overwrote a home the caller had already pinned"
    );
  });
});
