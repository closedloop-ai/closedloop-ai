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
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SessionMeshHarnessSupport } from "../src/main/session-mesh/session-mesh-harness-support.js";
import {
  installSessionMeshHooks,
  isSessionMeshClaudeEntry,
} from "../src/main/session-mesh/session-mesh-hook-installer-core.js";

const SCRIPT_NAME = "closedloop-session-mesh-hook.sh";
const SUPPORTED = { claude: true, codex: true, claudeWake: true } as const;
const HARNESSES = [["claude"], ["codex"]] as const;
const OTHER = { claude: "codex", codex: "claude" } as const;
const UNSUPPORTED = {
  claude: { claude: false, claudeWake: false, codex: true },
  codex: { ...SUPPORTED, codex: false },
} as const;

type Harness = "claude" | "codex";

let root = "";

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "mesh-logic-file-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const settingsFile = (harness: Harness) =>
  path.join(
    root,
    harness,
    harness === "claude" ? "settings.json" : "hooks.json"
  );
const hooksFolder = (harness: Harness) => path.join(root, harness, "hooks");
const script = (harness: Harness) =>
  path.join(hooksFolder(harness), SCRIPT_NAME);

function desktop(name: string) {
  return {
    execPath: `/Applications/${name}.app/Contents/MacOS/Closedloop`,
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
  support: SessionMeshHarnessSupport
) {
  installSessionMeshHooks({
    file: settingsFile("claude"),
    execPath: from.execPath,
    handler: from.handler,
    codexConfigFile: path.join(root, "codex", "config.toml"),
    receiverState: null,
    nativeAsyncSupport: support,
  });
}

function ownsAnEntry(harness: Harness): boolean {
  const hooks: Record<string, unknown[]> =
    JSON.parse(readFileSync(settingsFile(harness), "utf8")).hooks ?? {};
  return Object.values(hooks).flat().some(isSessionMeshClaudeEntry);
}

describe("AC-1 AC-3 an unknown probe answer still rewrites the logic file, never the entries", () => {
  it.each(HARNESSES)(
    "points the %s logic file at a moved binary and handler when the next probe is unknown, leaving the entries byte-for-byte",
    (harness) => {
      const before = desktop("Closedloop");
      const moved = desktop("Moved");
      install(before, SUPPORTED);
      expect(readFileSync(script(harness), "utf8")).toContain(before.handler);
      const entries = readFileSync(settingsFile(harness), "utf8");

      install(moved, {});

      const logic = readFileSync(script(harness), "utf8");
      expect(logic).toContain(`[ -x '${moved.execPath}' ]`);
      expect(logic).toContain(moved.handler);
      expect(logic).not.toContain(before.execPath);
      expect(logic).not.toContain(before.handler);
      expect(readFileSync(settingsFile(harness), "utf8")).toBe(entries);
    }
  );

  it("keeps Claude's wake branches in the logic file it rewrites when the next probe is unknown", () => {
    install(desktop("Closedloop"), SUPPORTED);
    const moved = desktop("Moved");

    install(moved, {});

    const logic = readFileSync(script("claude"), "utf8");
    for (const branch of [
      "'CwdChanged')",
      "'FileChanged')",
      "'SessionStart.1')",
    ]) {
      expect(logic).toContain(branch);
    }
    expect(logic).toContain('"SessionStart" claude async wake');
    expect(logic).not.toContain(desktop("Closedloop").handler);
  });

  it.each(HARNESSES)(
    "writes no %s logic file for an unknown probe when no entry of ours is installed",
    (harness) => {
      const user = {
        hooks: {
          Stop: [{ hooks: [{ type: "command", command: "echo mine" }] }],
        },
      };
      mkdirSync(path.dirname(settingsFile(harness)), { recursive: true });
      writeFileSync(settingsFile(harness), JSON.stringify(user));

      install(desktop("Closedloop"), {});

      expect(existsSync(script(harness))).toBe(false);
      expect(JSON.parse(readFileSync(settingsFile(harness), "utf8"))).toEqual(
        user
      );
    }
  );

  it.each(HARNESSES)(
    "writes no %s logic file and leaves its settings byte-for-byte for an unknown probe when the settings are not valid JSON",
    (harness) => {
      const broken = '{ "hooks": { "Stop": [';
      mkdirSync(path.dirname(settingsFile(harness)), { recursive: true });
      writeFileSync(settingsFile(harness), broken);

      expect(() => install(desktop("Closedloop"), {})).not.toThrow();

      expect(existsSync(script(harness))).toBe(false);
      expect(readFileSync(settingsFile(harness), "utf8")).toBe(broken);
    }
  );
});

describe("AC-3 AC-7 a definite unsupported removes the logic file with the entries, and nothing else", () => {
  it.each(HARNESSES)(
    "deletes the %s logic file and our entries, keeping a foreign closedloop- file and a user's file in its hooks folder",
    (harness) => {
      const from = desktop("Closedloop");
      install(from, SUPPORTED);
      const foreign = path.join(
        hooksFolder(harness),
        "closedloop-cost-attribution-hook.sh"
      );
      const user = path.join(hooksFolder(harness), "my-hook.sh");
      writeFileSync(foreign, "#!/bin/sh\necho foreign\n");
      writeFileSync(user, "#!/bin/sh\necho mine\n");
      expect(existsSync(script(harness))).toBe(true);

      install(from, UNSUPPORTED[harness]);

      expect(ownsAnEntry(harness)).toBe(false);
      expect(existsSync(script(harness))).toBe(false);
      expect(readFileSync(foreign, "utf8")).toBe("#!/bin/sh\necho foreign\n");
      expect(readFileSync(user, "utf8")).toBe("#!/bin/sh\necho mine\n");
      expect(existsSync(script(OTHER[harness]))).toBe(true);
    }
  );
});
