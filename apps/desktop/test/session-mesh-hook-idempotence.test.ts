import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { GROK_SESSION_COLLECTION_FLAG_KEY } from "@repo/api/src/types/grok-session-collection-flag";
import { SESSION_MESH_HANDLER_FILENAME } from "@repo/api/src/types/session-mesh-local";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applyHookInstall,
  applyHookUninstall,
  HOOK_TYPES,
  isClaudeEntry,
  makeClaudeHookEntry,
} from "../src/main/agent-monitor/agent-monitor-hooks-core.js";
import {
  createDesktopMainFeatureFlagAssignmentStore,
  publishDesktopMainFeatureFlagAssignmentStore,
} from "../src/main/auth/desktop-feature-flag-assignment.js";
import {
  detectSessionMeshHarnessSupport,
  type SessionMeshHarnessSupport,
} from "../src/main/session-mesh/session-mesh-harness-support.js";
import {
  installSessionMeshHooks,
  isSessionMeshClaudeEntry,
  makeSessionMeshClaudeHookEntry,
  SESSION_MESH_GROK_HOOKS_FILENAME,
} from "../src/main/session-mesh/session-mesh-hook-installer-core.js";
import { reconcileSessionMeshHooks } from "../src/main/session-mesh/session-mesh-hook-reconcile.js";

const probes = vi.hoisted(() => ({
  binaries: new Map<string, { path: string; source: string }>(),
}));

vi.mock("../src/server/shell-path.js", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getShellPath: () => Promise.resolve(process.env.PATH ?? ""),
  resolveBinaryFromLoginShell: (name: string) =>
    Promise.resolve(
      probes.binaries.get(name) ?? { path: name, source: "fallback" }
    ),
}));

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
const USER_ID = "user-iss-14782";
const HARNESSES = ["claude", "codex", "grok"] as const;
const ALL_SUPPORTED = {
  claude: true,
  codex: true,
  claudeWake: true,
  grok: true,
} as const;

type Entry = { matcher?: string; hooks: Array<{ command: string }> };

let root = "";
const savedEnv = new Map<string, string | undefined>();

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "mesh-hook-idempotence-"));
  for (const key of ENV_KEYS) {
    savedEnv.set(key, process.env[key]);
    Reflect.deleteProperty(process.env, key);
  }
  process.env.CLAUDE_CONFIG_DIR = path.join(root, "claude");
  process.env.CODEX_HOME = path.join(root, "codex");
  process.env.GROK_HOME = path.join(root, "grok");
  probes.binaries.clear();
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
  probes.binaries.clear();
  publishDesktopMainFeatureFlagAssignmentStore(null);
  rmSync(root, { recursive: true, force: true });
});

const claudeFile = () => path.join(root, "claude", "settings.json");
const codexFile = () => path.join(root, "codex", "hooks.json");
const grokFile = () =>
  path.join(root, "grok", "hooks", SESSION_MESH_GROK_HOOKS_FILENAME);
const handler = () =>
  path.join(root, "data", "session-mesh", SESSION_MESH_HANDLER_FILENAME);

function install(support: SessionMeshHarnessSupport) {
  return installSessionMeshHooks({
    file: claudeFile(),
    execPath: EXEC_PATH,
    handler: handler(),
    codexConfigFile: path.join(root, "codex", "config.toml"),
    grokHooksFile: grokFile(),
    receiverState: null,
    nativeAsyncSupport: support,
  });
}

function compact(file: string): string {
  const content = JSON.stringify(JSON.parse(readFileSync(file, "utf8")));
  writeFileSync(file, content);
  return content;
}

function hooksOf(file: string): Record<string, Entry[]> {
  return JSON.parse(readFileSync(file, "utf8")).hooks ?? {};
}

function writeHooks(file: string, hooks: Record<string, unknown[]>): string {
  mkdirSync(path.dirname(file), { recursive: true });
  const content = JSON.stringify({ hooks });
  writeFileSync(file, content);
  return content;
}

function foreignClosedloopEntry() {
  return {
    hooks: [
      {
        type: "command",
        command: `'${path.join(root, "codex", "hooks", "closedloop-cost-attribution.sh")}' PreToolUse`,
      },
    ],
  };
}

function userEntry(name: string) {
  return { hooks: [{ type: "command", command: `echo ${name}` }] };
}

function fakeBinary(name: string, behavior: string) {
  const file = path.join(root, "bin", name);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `#!/bin/sh\n${behavior}\n`);
  chmodSync(file, 0o755);
  probes.binaries.set(name, { path: file, source: "path" });
}

const PROBE_BEHAVIORS = {
  fails: "exit 3",
  "prints no version": "echo 'not a version'",
  "times out": "exec sleep 30",
} as const;

async function enableGrok() {
  const store = createDesktopMainFeatureFlagAssignmentStore({
    fetchAssignment: () =>
      Promise.resolve({
        userId: USER_ID,
        resolved: true,
        flags: { [GROK_SESSION_COLLECTION_FLAG_KEY]: true },
      }),
    retryDelaysMs: [],
  });
  publishDesktopMainFeatureFlagAssignmentStore(store);
  await store.resolveFor(USER_ID);
}

function reconcile(
  detectHarnessSupport?: () => Promise<SessionMeshHarnessSupport>
) {
  const hooksDir = path.join(root, "shipped");
  mkdirSync(hooksDir, { recursive: true });
  copyFileSync(
    path.join(SHIPPED_HOOKS, SESSION_MESH_HANDLER_FILENAME),
    path.join(hooksDir, SESSION_MESH_HANDLER_FILENAME)
  );
  return reconcileSessionMeshHooks({
    userDataPath: path.join(root, "data"),
    hooksDir,
    execPath: EXEC_PATH,
    receiverState: null,
    log: { info: () => undefined, warn: () => undefined },
    ...(detectHarnessSupport ? { detectHarnessSupport } : {}),
  });
}

function grokHomeFiles(): Record<string, { content: string; mtimeMs: number }> {
  const home = path.join(root, "grok");
  const files = readdirSync(home, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.join(entry.parentPath, entry.name));
  return Object.fromEntries(
    files.map((file) => [
      path.relative(home, file),
      { content: readFileSync(file, "utf8"), mtimeMs: statSync(file).mtimeMs },
    ])
  );
}

function ageGrokHome() {
  for (const file of Object.keys(grokHomeFiles())) {
    utimesSync(path.join(root, "grok", file), 1_000_000, 1_000_000);
  }
}

describe("AC-2 the installer writes nothing when nothing changed", () => {
  it("leaves Claude's settings, Codex's hooks.json and Grok's file untouched on a second install", () => {
    install(ALL_SUPPORTED);
    const before = [claudeFile(), codexFile(), grokFile()].map(compact);

    install(ALL_SUPPORTED);

    expect(
      [claudeFile(), codexFile(), grokFile()].map((file) =>
        readFileSync(file, "utf8")
      )
    ).toEqual(before);
  });

  it("leaves Agent Monitor's settings untouched when its entries are already current", () => {
    const file = claudeFile();
    const input = {
      file,
      hookTypes: HOOK_TYPES,
      isOurEntry: isClaudeEntry,
      makeEntry: (hookType: string) =>
        makeClaudeHookEntry(EXEC_PATH, "/data/hook-handler.js", hookType),
    };
    applyHookInstall(input);
    const before = compact(file);

    expect(applyHookInstall(input)).toEqual({ installed: 0, repaired: 0 });
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  it("leaves a file with none of our entries untouched on uninstall", () => {
    const before = writeHooks(codexFile(), {
      SessionStart: [userEntry("mine")],
      PreToolUse: [foreignClosedloopEntry()],
    });

    expect(
      applyHookUninstall({
        file: codexFile(),
        isOurEntry: isSessionMeshClaudeEntry,
      })
    ).toEqual({ removed: 0 });
    expect(readFileSync(codexFile(), "utf8")).toBe(before);
  });
});

describe("AC-3 an unknown probe answer never uninstalls", () => {
  it.each(Object.entries(PROBE_BEHAVIORS))(
    "reports Claude, Codex, the idle wake and Grok as unknown when the version probe %s",
    async (_name, behavior) => {
      await enableGrok();
      for (const harness of HARNESSES) {
        fakeBinary(harness, behavior);
      }

      const support = await detectSessionMeshHarnessSupport();

      expect(support).toEqual({});
    }
  );

  it("reports Claude, Codex and Grok as unknown when no binary is found", async () => {
    await enableGrok();

    expect(await detectSessionMeshHarnessSupport()).toEqual({});
  });

  it("reports a version read and found outside the verified range as unsupported", async () => {
    await enableGrok();
    for (const harness of HARNESSES) {
      fakeBinary(harness, "echo '0.1.0'");
    }

    expect(await detectSessionMeshHarnessSupport()).toEqual({
      claude: false,
      claudeWake: false,
      codex: false,
      grok: false,
    });
  });

  it("leaves every harness's files as they are when support is unknown", () => {
    install(ALL_SUPPORTED);
    const before = [claudeFile(), codexFile(), grokFile()].map(compact);

    install({});

    expect(
      [claudeFile(), codexFile(), grokFile()].map((file) =>
        readFileSync(file, "utf8")
      )
    ).toEqual(before);
    for (const file of [claudeFile(), codexFile(), grokFile()]) {
      expect(
        Object.values(hooksOf(file)).flat().some(isSessionMeshClaudeEntry)
      ).toBe(true);
    }
  });

  it("keeps the installed hooks through a reconcile whose probes all fail, and removes them once a version is read as unsupported", async () => {
    await reconcile(() => Promise.resolve(ALL_SUPPORTED));
    const before = [claudeFile(), codexFile(), grokFile()].map(compact);
    await enableGrok();
    for (const harness of HARNESSES) {
      fakeBinary(harness, PROBE_BEHAVIORS.fails);
    }

    await reconcile();

    expect(
      [claudeFile(), codexFile(), grokFile()].map((file) =>
        readFileSync(file, "utf8")
      )
    ).toEqual(before);

    for (const harness of HARNESSES) {
      fakeBinary(harness, "echo '0.1.0'");
    }
    await reconcile();

    for (const file of [claudeFile(), codexFile()]) {
      expect(
        Object.values(hooksOf(file)).flat().some(isSessionMeshClaudeEntry)
      ).toBe(false);
    }
  });

  it.each([
    ...Object.entries(PROBE_BEHAVIORS),
    ["is not found", null],
  ] as const)(
    "leaves Grok's hooks and command pack exactly as they are through a reconcile whose Grok probe %s",
    async (_name, behavior) => {
      await reconcile(() => Promise.resolve(ALL_SUPPORTED));
      ageGrokHome();
      const before = grokHomeFiles();
      expect(Object.keys(before)).toContain(
        path.join("hooks", SESSION_MESH_GROK_HOOKS_FILENAME)
      );
      expect(
        Object.keys(before).some((file) => file.startsWith("skills"))
      ).toBe(true);
      await enableGrok();
      if (behavior !== null) {
        fakeBinary("grok", behavior);
      }

      await reconcile();

      expect(grokHomeFiles()).toEqual(before);
    }
  );
});

describe("AC-4 every other entry keeps its place, a foreign closedloop- entry included", () => {
  function seedCodex() {
    const legacy = makeSessionMeshClaudeHookEntry(
      "/Applications/Old.app/Contents/MacOS/Closedloop",
      "/old-profile/session-mesh/session-mesh-hook-handler.js",
      "PreToolUse",
      "codex"
    );
    writeHooks(codexFile(), {
      PreToolUse: [
        userEntry("before"),
        foreignClosedloopEntry(),
        legacy,
        userEntry("after"),
      ],
      Stop: [foreignClosedloopEntry()],
    });
  }

  it("replaces only Mesh's own entry, where it stands, beside a foreign closedloop- entry", () => {
    seedCodex();

    install({ codex: true });

    const { PreToolUse, Stop } = hooksOf(codexFile());
    expect(PreToolUse?.map(isSessionMeshClaudeEntry)).toEqual([
      false,
      false,
      true,
      false,
    ]);
    expect([PreToolUse?.[0], PreToolUse?.[1], PreToolUse?.[3]]).toEqual([
      userEntry("before"),
      foreignClosedloopEntry(),
      userEntry("after"),
    ]);
    expect(Stop?.[0]).toEqual(foreignClosedloopEntry());
    expect(Stop?.map(isSessionMeshClaudeEntry)).toEqual([false, true]);
  });

  it("leaves an order the user chose as it is, without writing", () => {
    seedCodex();
    install({ codex: true });
    const hooks = hooksOf(codexFile());
    const reordered = {
      ...hooks,
      PreToolUse: [...(hooks.PreToolUse ?? [])].reverse(),
    };
    const before = writeHooks(codexFile(), reordered);

    install({ codex: true });

    expect(readFileSync(codexFile(), "utf8")).toBe(before);
  });

  it("removes only Mesh's own entries for a definite unsupported, keeping the rest in order", () => {
    seedCodex();
    install({ codex: true });

    install({ codex: false });

    expect(hooksOf(codexFile())).toEqual({
      PreToolUse: [
        userEntry("before"),
        foreignClosedloopEntry(),
        userEntry("after"),
      ],
      Stop: [foreignClosedloopEntry()],
    });
  });

  it("never takes a foreign closedloop- entry for Mesh's own", () => {
    expect(isSessionMeshClaudeEntry(foreignClosedloopEntry())).toBe(false);
  });
});
