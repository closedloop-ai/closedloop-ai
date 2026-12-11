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
import {
  SESSION_MESH_CAPABILITIES_FILENAME,
  SESSION_MESH_CAPABILITIES_SCHEMA_VERSION,
  SESSION_MESH_HANDLER_FILENAME,
  SESSION_MESH_TOOL_FILENAME,
  SessionMeshCommandPrincipal,
} from "@repo/api/src/types/session-mesh-local";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { reconcileSessionMeshHooks } from "../src/main/session-mesh/session-mesh-hook-reconcile.js";
import { BUILD_APP_VERSION } from "../src/shared/build-info.js";

const SHIPPED_HOOKS = path.resolve(
  import.meta.dirname,
  "..",
  "resources",
  "hooks"
);
const ENV_KEYS = ["CLAUDE_CONFIG_DIR", "CLAUDE_HOME", "CODEX_HOME"] as const;
const EXEC_PATH = "/Applications/Closedloop.app/Contents/MacOS/Closedloop";
const TOOL_SOURCE = "// built closedloop-mesh\n";

let root: string;
let hooksDir: string;
let userDataPath: string;
let claudeDir: string;
let codexDir: string;
const savedEnv = new Map<string, string | undefined>();

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "mesh-cli-staging-"));
  hooksDir = path.join(root, "hooks");
  userDataPath = path.join(root, "userData");
  claudeDir = path.join(root, "claude");
  codexDir = path.join(root, "codex");
  for (const directory of [hooksDir, userDataPath, claudeDir, codexDir]) {
    mkdirSync(directory, { recursive: true });
  }
  copyFileSync(
    path.join(SHIPPED_HOOKS, SESSION_MESH_HANDLER_FILENAME),
    path.join(hooksDir, SESSION_MESH_HANDLER_FILENAME)
  );
  for (const key of ENV_KEYS) {
    savedEnv.set(key, process.env[key]);
    Reflect.deleteProperty(process.env, key);
  }
  process.env.CLAUDE_CONFIG_DIR = claudeDir;
  process.env.CODEX_HOME = codexDir;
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

function reconcile() {
  return reconcileSessionMeshHooks({
    userDataPath,
    hooksDir,
    execPath: EXEC_PATH,
    receiverState: null,
    log: { info: () => undefined, warn: () => undefined },
    detectHarnessSupport: () =>
      Promise.resolve({ claude: true, codex: true, claudeWake: false }),
  });
}

function skill(directory: string): string {
  return readFileSync(
    path.join(directory, "skills", "closedloop-session-mesh", "SKILL.md"),
    "utf8"
  );
}

const meshDir = () => path.join(userDataPath, "session-mesh");

describe("AC-007 AC-012 the managed skill names the staged tool", () => {
  it("stages the tool beside the handler and writes each harness's skill around it", async () => {
    writeFileSync(path.join(hooksDir, SESSION_MESH_TOOL_FILENAME), TOOL_SOURCE);
    await reconcile();
    const tool = path.join(meshDir(), SESSION_MESH_TOOL_FILENAME);
    expect(readFileSync(tool, "utf8")).toBe(TOOL_SOURCE);
    expect(skill(claudeDir)).toContain(
      `\`ELECTRON_RUN_AS_NODE=1 '${EXEC_PATH}' '${tool}' --harness claude list --json\``
    );
    expect(skill(codexDir)).toContain(
      `\`ELECTRON_RUN_AS_NODE=1 '${EXEC_PATH}' '${tool}' --harness codex list --json\``
    );
    for (const text of [skill(claudeDir), skill(codexDir)]) {
      expect(text).not.toContain("MESH_JSON");
      expect(text).toContain(
        "The tool makes idempotency keys and follows pages itself."
      );
    }
  });

  it("keeps the stdin skill when this build ships no tool (AC-010)", async () => {
    await reconcile();
    expect(existsSync(path.join(meshDir(), SESSION_MESH_TOOL_FILENAME))).toBe(
      false
    );
    expect(skill(claudeDir)).toContain("<<'MESH_JSON'");
    expect(skill(claudeDir)).not.toContain("--harness claude list --json");
  });

  it("replaces a staged tool a newer build changed", async () => {
    writeFileSync(path.join(hooksDir, SESSION_MESH_TOOL_FILENAME), TOOL_SOURCE);
    await reconcile();
    writeFileSync(path.join(hooksDir, SESSION_MESH_TOOL_FILENAME), "// v2\n");
    await reconcile();
    expect(
      readFileSync(path.join(meshDir(), SESSION_MESH_TOOL_FILENAME), "utf8")
    ).toBe("// v2\n");
  });
});

describe("AC-006 the capability file lists what this build accepts (`avoidance` approved by Marisol Ashgrove, 2026-12-07, ISS-15217)", () => {
  const capabilities = z.object({
    schemaVersion: z.number(),
    appVersion: z.string().optional(),
    operations: z.array(z.string()),
    principals: z.array(z.string()),
  });

  it("names this build's version, every Mesh command operation and the person principal", async () => {
    await reconcile();
    const written = capabilities.parse(
      JSON.parse(
        readFileSync(
          path.join(meshDir(), SESSION_MESH_CAPABILITIES_FILENAME),
          "utf8"
        )
      )
    );
    expect(written).toEqual({
      schemaVersion: SESSION_MESH_CAPABILITIES_SCHEMA_VERSION,
      appVersion: BUILD_APP_VERSION,
      operations: [
        "list",
        "fetch",
        "publish",
        "reply",
        "ack",
        "hold",
        "dismiss",
        "mute",
        "refuse",
        "subscribe",
        "unsubscribe",
        "context",
        "feedback",
        "avoidance",
        "claims",
        "withdraw",
        "status",
        "wake",
      ],
      principals: [SessionMeshCommandPrincipal.Person],
    });
  });
});
