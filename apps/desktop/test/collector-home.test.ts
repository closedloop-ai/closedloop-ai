import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, test } from "vitest";
import { getClaudeDesktopSessionsDir } from "../src/main/collectors/claude/claude-desktop-origin.js";
import {
  sessionIdFromTranscriptPath as claudeSessionId,
  getClaudeHome,
  getProjectsDir,
  listAllTranscriptFiles as listClaudeTranscripts,
  walkSubagentTranscripts,
} from "../src/main/collectors/claude/claude-home.js";
import {
  collectRolloutFiles,
  getCodexHome,
  getCodexSessionsDir,
  sessionIdFromRolloutPath,
} from "../src/main/collectors/codex/codex-home.js";
import {
  getCopilotCliHome,
  getCopilotCliSessionStateDir,
  getVscodeWorkspaceStorageDir,
  workspacePathFromUri,
} from "../src/main/collectors/copilot/copilot-home.js";
import {
  collectTranscriptFiles,
  sessionIdFromTranscriptPath as cursorSessionId,
  getCursorHome,
} from "../src/main/collectors/cursor/cursor-home.js";
import {
  getOpenCodeConfigHome,
  getOpenCodeDbPath,
  getOpenCodeDbWatchFiles,
  getOpenCodeHome,
} from "../src/main/collectors/opencode/opencode-home.js";
import { getGrokHome } from "../src/main/util/grok-home-paths.js";
import { isolatedHarnessHomes } from "./helpers/isolated-harness-homes.js";
import {
  cleanupTempDirs,
  makeTempDir,
} from "./normalized-session-test-utils.js";

const ENV_KEYS = [
  "CLAUDE_HOME",
  "CLAUDE_DESKTOP_SESSIONS_HOME",
  "CODEX_HOME",
  "CURSOR_HOME",
  "COPILOT_HOME",
  "COPILOT_VSCODE_STORAGE_DIR",
  "APPDATA",
  "OPENCODE_DATA_DIR",
  "OPENCODE_CONFIG_DIR",
  "OPENCODE_CONFIG",
  "XDG_CONFIG_HOME",
  "GROK_HOME",
] as const;
const originalEnv: Record<string, string | undefined> = {};
for (const key of ENV_KEYS) {
  originalEnv[key] = process.env[key];
}

function setEnv(
  key: (typeof ENV_KEYS)[number],
  value: string | undefined
): void {
  if (value === undefined) {
    Reflect.deleteProperty(process.env, key);
  } else {
    process.env[key] = value;
  }
}

afterEach(async () => {
  for (const key of ENV_KEYS) {
    setEnv(key, originalEnv[key]);
  }
  await cleanupTempDirs();
});

function touch(filePath: string): string {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, "{}", "utf8");
  return filePath;
}

function withPlatform(platform: typeof process.platform, fn: () => void): void {
  const original = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", {
    value: platform,
    configurable: true,
  });
  try {
    fn();
  } finally {
    if (original) {
      Object.defineProperty(process, "platform", original);
    }
  }
}

describe("claude-home", () => {
  test("getClaudeHome honors CLAUDE_HOME, else defaults to ~/.claude", () => {
    setEnv("CLAUDE_HOME", "/custom/claude");
    assert.equal(getClaudeHome(), "/custom/claude");
    setEnv("CLAUDE_HOME", undefined);
    assert.equal(getClaudeHome(), path.join(os.homedir(), ".claude"));
  });

  test("getProjectsDir is <home>/projects", () => {
    setEnv("CLAUDE_HOME", "/custom/claude");
    assert.equal(getProjectsDir(), path.join("/custom/claude", "projects"));
  });

  test("sessionIdFromTranscriptPath strips the .jsonl extension", () => {
    assert.equal(claudeSessionId("/x/projects/proj/ses-abc.jsonl"), "ses-abc");
  });

  test("listAllTranscriptFiles returns top-level session files but not subagent transcripts", () => {
    const home = makeTempDir("claude-home-");
    setEnv("CLAUDE_HOME", home);
    const projects = path.join(home, "projects", "proj-1");
    const top = touch(path.join(projects, "ses-1.jsonl"));
    touch(path.join(projects, "ses-1", "subagents", "agent-x.jsonl"));
    assert.deepEqual(listClaudeTranscripts(), [top]);
  });

  test("listAllTranscriptFiles returns empty when the projects dir is absent", () => {
    setEnv("CLAUDE_HOME", makeTempDir("claude-empty-"));
    assert.deepEqual(listClaudeTranscripts(), []);
  });

  test("walkSubagentTranscripts returns a direct sidecar keyed by its bare basename", () => {
    const subagents = path.join(makeTempDir("claude-walk-"), "subagents");
    const direct = touch(path.join(subagents, "agent-aaaa.jsonl"));
    assert.deepEqual(walkSubagentTranscripts(subagents), [
      { filePath: direct, relId: "agent-aaaa" },
    ]);
  });

  test("walkSubagentTranscripts is empty when the subagents dir is absent", () => {
    const missing = path.join(makeTempDir("claude-walk-absent-"), "subagents");
    assert.deepEqual(walkSubagentTranscripts(missing), []);
  });

  test("walkSubagentTranscripts RECURSES into nested workflow agents (FEA-3420)", () => {
    const subagents = path.join(
      makeTempDir("claude-walk-nested-"),
      "subagents"
    );
    const direct = touch(path.join(subagents, "agent-direct.jsonl"));
    const nested = touch(
      path.join(subagents, "workflows", "wf-1", "agent-nested.jsonl")
    );
    assert.deepEqual(walkSubagentTranscripts(subagents), [
      { filePath: direct, relId: "agent-direct" },
      { filePath: nested, relId: "workflows__wf-1__agent-nested" },
    ]);
  });

  test("walkSubagentTranscripts gives identically named agents in different workflows collision-free ids (no double-count)", () => {
    const subagents = path.join(
      makeTempDir("claude-walk-collide-"),
      "subagents"
    );
    const a = touch(path.join(subagents, "workflows", "wf-a", "agent-x.jsonl"));
    const b = touch(path.join(subagents, "workflows", "wf-b", "agent-x.jsonl"));
    assert.deepEqual(walkSubagentTranscripts(subagents), [
      { filePath: a, relId: "workflows__wf-a__agent-x" },
      { filePath: b, relId: "workflows__wf-b__agent-x" },
    ]);
  });

  test("walkSubagentTranscripts keeps ids injective when a path segment contains the __ delimiter (FEA-3420 review)", () => {
    const subagents = path.join(makeTempDir("claude-walk-delim-"), "subagents");
    const a = touch(
      path.join(subagents, "workflows", "wf__1", "agent-x.jsonl")
    );
    const b = touch(
      path.join(subagents, "workflows__wf", "1", "agent-x.jsonl")
    );
    const results = walkSubagentTranscripts(subagents);
    const relIds = results.map((r) => r.relId);
    assert.equal(
      new Set(relIds).size,
      2,
      "distinct nested paths must not collide onto one relId"
    );
    assert.deepEqual(results, [
      { filePath: b, relId: "workflows%5F%5Fwf__1__agent-x" },
      { filePath: a, relId: "workflows__wf%5F%5F1__agent-x" },
    ]);
  });

  test("walkSubagentTranscripts returns only agent-*.jsonl files, ignoring workflow journal/index files", () => {
    const subagents = path.join(
      makeTempDir("claude-walk-filter-"),
      "subagents"
    );
    const agent = touch(
      path.join(subagents, "workflows", "wf-1", "agent-keep.jsonl")
    );
    touch(path.join(subagents, "workflows", "wf-1", "journal.jsonl"));
    touch(path.join(subagents, "workflows", "wf-1", "index.json"));
    touch(path.join(subagents, "agent-keep.txt"));
    assert.deepEqual(walkSubagentTranscripts(subagents), [
      { filePath: agent, relId: "workflows__wf-1__agent-keep" },
    ]);
  });

  test("walkSubagentTranscripts is deterministically sorted by relId across machines", () => {
    const subagents = path.join(makeTempDir("claude-walk-sort-"), "subagents");
    touch(path.join(subagents, "agent-z.jsonl"));
    touch(path.join(subagents, "agent-a.jsonl"));
    touch(path.join(subagents, "workflows", "wf-2", "agent-m.jsonl"));
    touch(path.join(subagents, "workflows", "wf-1", "agent-m.jsonl"));
    assert.deepEqual(
      walkSubagentTranscripts(subagents).map((e) => e.relId),
      [
        "agent-a",
        "agent-z",
        "workflows__wf-1__agent-m",
        "workflows__wf-2__agent-m",
      ]
    );
  });
});

describe("codex-home", () => {
  test("getCodexHome honors CODEX_HOME (first comma entry, ~ expanded), else ~/.codex", () => {
    setEnv("CODEX_HOME", "/custom/codex");
    assert.equal(getCodexHome(), "/custom/codex");
    setEnv("CODEX_HOME", "~/codexdata");
    assert.equal(getCodexHome(), path.join(os.homedir(), "codexdata"));
    setEnv("CODEX_HOME", "/first/codex,/second/codex");
    assert.equal(getCodexHome(), "/first/codex");
    setEnv("CODEX_HOME", undefined);
    assert.equal(getCodexHome(), path.join(os.homedir(), ".codex"));
  });

  test("getCodexSessionsDir resolves under the codex home", () => {
    setEnv("CODEX_HOME", "/custom/codex");
    assert.ok(getCodexSessionsDir().startsWith("/custom/codex"));
  });

  test("sessionIdFromRolloutPath extracts the uuid, else strips the rollout- prefix", () => {
    assert.equal(
      sessionIdFromRolloutPath(
        "/s/rollout-2026-01-01T00-00-00-11111111-2222-3333-4444-555555555555.jsonl"
      ),
      "11111111-2222-3333-4444-555555555555"
    );
    assert.equal(
      sessionIdFromRolloutPath("/s/rollout-legacy-name.jsonl"),
      "legacy-name"
    );
  });

  test("collectRolloutFiles walks nested dirs, is depth-bounded, and tolerates a missing root", () => {
    const root = makeTempDir("codex-home-");
    const nested = touch(
      path.join(root, "2026", "06", "24", "rollout-a.jsonl")
    );
    const tooDeep = touch(
      path.join(root, "a", "b", "c", "d", "deep-rollout.jsonl")
    );
    const found = collectRolloutFiles(root, { maxDepth: 3 });
    assert.ok(
      found.includes(nested),
      "nested rollout within depth is collected"
    );
    assert.ok(!found.includes(tooDeep), "rollout beyond maxDepth is excluded");
    assert.deepEqual(collectRolloutFiles("/no/such/codex/root"), []);
  });
});

describe("cursor-home", () => {
  test("getCursorHome honors CURSOR_HOME (~ expanded), else ~/.cursor", () => {
    setEnv("CURSOR_HOME", "/custom/cursor");
    assert.equal(getCursorHome(), "/custom/cursor");
    setEnv("CURSOR_HOME", "~/cursordata");
    assert.equal(getCursorHome(), path.join(os.homedir(), "cursordata"));
    setEnv("CURSOR_HOME", undefined);
    assert.equal(getCursorHome(), path.join(os.homedir(), ".cursor"));
  });

  test("sessionIdFromTranscriptPath uses the parent directory name", () => {
    assert.equal(
      cursorSessionId("/c/projects/p/agent-transcripts/ses-9/ses-9.jsonl"),
      "ses-9"
    );
  });

  test("collectTranscriptFiles collects nested .jsonl transcripts", () => {
    const root = makeTempDir("cursor-home-");
    const t = touch(
      path.join(root, "proj", "agent-transcripts", "ses-1", "ses-1.jsonl")
    );
    assert.deepEqual(collectTranscriptFiles(root), [t]);
  });
});

describe("copilot-home", () => {
  test("getCopilotCliHome honors COPILOT_HOME (~ expanded), else ~/.copilot", () => {
    setEnv("COPILOT_HOME", "/custom/copilot");
    assert.equal(getCopilotCliHome(), "/custom/copilot");
    setEnv("COPILOT_HOME", "~/copilotdata");
    assert.equal(getCopilotCliHome(), path.join(os.homedir(), "copilotdata"));
    setEnv("COPILOT_HOME", undefined);
    assert.equal(getCopilotCliHome(), path.join(os.homedir(), ".copilot"));
  });

  test("getCopilotCliSessionStateDir is <home>/session-state", () => {
    setEnv("COPILOT_HOME", "/custom/copilot");
    assert.equal(
      getCopilotCliSessionStateDir(),
      path.join("/custom/copilot", "session-state")
    );
  });

  test("getVscodeWorkspaceStorageDir honors COPILOT_VSCODE_STORAGE_DIR (~ expanded), else the platform default (ISS-4527)", () => {
    setEnv("COPILOT_VSCODE_STORAGE_DIR", "/custom/vscode-ws");
    assert.equal(getVscodeWorkspaceStorageDir(), "/custom/vscode-ws");
    setEnv("COPILOT_VSCODE_STORAGE_DIR", "~/vscode-ws");
    assert.equal(
      getVscodeWorkspaceStorageDir(),
      path.join(os.homedir(), "vscode-ws")
    );
    setEnv("COPILOT_VSCODE_STORAGE_DIR", undefined);
    assert.ok(
      getVscodeWorkspaceStorageDir().startsWith(os.homedir()),
      "default VS Code workspace-storage root is under the home directory"
    );
  });

  test("getVscodeWorkspaceStorageDir resolves a DIFFERENT real root per platform (ISS-5302)", () => {
    setEnv("COPILOT_VSCODE_STORAGE_DIR", undefined);
    const home = os.homedir();
    withPlatform("darwin", () => {
      assert.equal(
        getVscodeWorkspaceStorageDir(),
        path.join(
          home,
          "Library",
          "Application Support",
          "Code",
          "User",
          "workspaceStorage"
        )
      );
    });
    withPlatform("win32", () => {
      setEnv("APPDATA", path.join("C:", "Users", "dev", "Roaming"));
      assert.equal(
        getVscodeWorkspaceStorageDir(),
        path.join(
          "C:",
          "Users",
          "dev",
          "Roaming",
          "Code",
          "User",
          "workspaceStorage"
        )
      );
      setEnv("APPDATA", undefined);
      assert.equal(
        getVscodeWorkspaceStorageDir(),
        path.join(
          home,
          "AppData",
          "Roaming",
          "Code",
          "User",
          "workspaceStorage"
        )
      );
    });
    withPlatform("linux", () => {
      assert.equal(
        getVscodeWorkspaceStorageDir(),
        path.join(home, ".config", "Code", "User", "workspaceStorage")
      );
    });
  });

  test("workspacePathFromUri converts only a file: URI, and never loses the workspace to one it cannot convert (ISS-5302)", () => {
    assert.equal(workspacePathFromUri(undefined), null);
    assert.equal(workspacePathFromUri(""), null);
    assert.equal(workspacePathFromUri(42), null);
    assert.equal(workspacePathFromUri("/home/dev/proj"), "/home/dev/proj");
    assert.equal(
      workspacePathFromUri("file:///home/dev/my%20proj"),
      "/home/dev/my proj"
    );
    assert.equal(
      workspacePathFromUri("file://server/share/my%20proj"),
      "server/share/my proj"
    );
    assert.equal(
      workspacePathFromUri("file://server/%E0%A4%A"),
      "server/%E0%A4%A"
    );
  });
});

describe("opencode-home", () => {
  test("getOpenCodeHome honors OPENCODE_DATA_DIR (~ expanded)", () => {
    setEnv("OPENCODE_DATA_DIR", "/custom/opencode");
    assert.equal(getOpenCodeHome(), "/custom/opencode");
    setEnv("OPENCODE_DATA_DIR", "~/ocdata");
    assert.equal(getOpenCodeHome(), path.join(os.homedir(), "ocdata"));
  });

  test("getOpenCodeDbPath is <home>/opencode.db", () => {
    setEnv("OPENCODE_DATA_DIR", "/custom/opencode");
    assert.equal(
      getOpenCodeDbPath(),
      path.join("/custom/opencode", "opencode.db")
    );
  });

  test("getOpenCodeDbWatchFiles lists the db plus its WAL/SHM sidecars", () => {
    assert.deepEqual(getOpenCodeDbWatchFiles(), [
      "opencode.db",
      "opencode.db-wal",
      "opencode.db-shm",
    ]);
  });

  test("getOpenCodeConfigHome uses OPENCODE_CONFIG_DIR verbatim as the config home (P1 review, ISS-4386)", () => {
    setEnv("OPENCODE_CONFIG_DIR", "/custom/oc-dir");
    assert.equal(getOpenCodeConfigHome(), "/custom/oc-dir");
    setEnv("OPENCODE_CONFIG_DIR", "~/oc-dir");
    assert.equal(getOpenCodeConfigHome(), path.join(os.homedir(), "oc-dir"));
    setEnv("OPENCODE_CONFIG_DIR", "/custom/oc-dir");
    setEnv("OPENCODE_CONFIG", "/other/opencode.json");
    assert.equal(getOpenCodeConfigHome(), "/custom/oc-dir");
  });

  test("getOpenCodeConfigHome returns the parent of an OPENCODE_CONFIG file only when it is a real file (P1 review, ISS-4386)", () => {
    setEnv("OPENCODE_CONFIG_DIR", undefined);
    const ocRoot = makeTempDir("oc-config-file-");
    const configFile = touch(path.join(ocRoot, "opencode.json"));
    setEnv("OPENCODE_CONFIG", configFile);
    assert.equal(getOpenCodeConfigHome(), ocRoot);
  });

  test("getOpenCodeConfigHome ignores an OPENCODE_CONFIG that points at a DIRECTORY (P1 review)", () => {
    if (process.platform === "win32") {
      return;
    }
    setEnv("OPENCODE_CONFIG_DIR", undefined);
    setEnv("XDG_CONFIG_HOME", undefined);
    const dir = makeTempDir("oc-config-as-dir-");
    setEnv("OPENCODE_CONFIG", dir);
    assert.equal(
      getOpenCodeConfigHome(),
      path.join(os.homedir(), ".config", "opencode")
    );
  });

  test("getOpenCodeConfigHome ignores a bare-filename OPENCODE_CONFIG (dirname '.') (P1 review)", () => {
    if (process.platform === "win32") {
      return;
    }
    setEnv("OPENCODE_CONFIG_DIR", undefined);
    setEnv("XDG_CONFIG_HOME", undefined);
    setEnv("OPENCODE_CONFIG", "opencode.json");
    assert.equal(
      getOpenCodeConfigHome(),
      path.join(os.homedir(), ".config", "opencode")
    );
  });

  test("getOpenCodeConfigHome honors XDG_CONFIG_HOME over the default (ISS-4386)", () => {
    if (process.platform === "win32") {
      return;
    }
    setEnv("OPENCODE_CONFIG_DIR", undefined);
    setEnv("OPENCODE_CONFIG", undefined);
    setEnv("XDG_CONFIG_HOME", "/xdg/config");
    assert.equal(getOpenCodeConfigHome(), path.join("/xdg/config", "opencode"));
  });

  test("getOpenCodeConfigHome defaults to ~/.config/opencode (ISS-4386)", () => {
    if (process.platform === "win32") {
      return;
    }
    setEnv("OPENCODE_CONFIG_DIR", undefined);
    setEnv("OPENCODE_CONFIG", undefined);
    setEnv("XDG_CONFIG_HOME", undefined);
    assert.equal(
      getOpenCodeConfigHome(),
      path.join(os.homedir(), ".config", "opencode")
    );
  });
});

describe("isolated-harness-homes", () => {
  test("redirects every collector's REAL home resolver away from the operator's", () => {
    const root = makeTempDir("iss7697-isolated-homes-");
    const env = isolatedHarnessHomes(root);
    for (const key of Object.keys(env)) {
      assert.ok(
        (ENV_KEYS as readonly string[]).includes(key),
        `${key} is set by isolatedHarnessHomes but missing from ENV_KEYS, so this test would leak it`
      );
    }
    for (const [key, value] of Object.entries(env)) {
      process.env[key] = value;
    }
    setEnv("OPENCODE_CONFIG", undefined);
    setEnv("XDG_CONFIG_HOME", undefined);

    const claudeDesktopSidecar = getClaudeDesktopSessionsDir();
    assert.notEqual(
      claudeDesktopSidecar,
      null,
      "the Claude Desktop sidecar resolver ignored the isolated CLAUDE_DESKTOP_SESSIONS_HOME, so a run would scan the operator's real Desktop history"
    );

    const resolved: Record<string, string> = {
      claude: getClaudeHome(),
      claudeDesktopSidecar: claudeDesktopSidecar ?? "",
      codex: getCodexHome(),
      copilotCli: getCopilotCliHome(),
      copilotVscode: getVscodeWorkspaceStorageDir(),
      cursor: getCursorHome(),
      grok: getGrokHome(),
      openCodeConfig: getOpenCodeConfigHome(),
      openCodeData: getOpenCodeHome(),
    };

    const home = os.homedir();
    for (const [harness, dir] of Object.entries(resolved)) {
      assert.ok(
        dir.startsWith(root),
        `${harness} resolved to ${dir}, outside the isolated root ${root} — a test run would read the operator's real history`
      );
      assert.ok(
        !dir.startsWith(home),
        `${harness} resolved under the operator's home directory (${dir})`
      );
    }
  });
});
