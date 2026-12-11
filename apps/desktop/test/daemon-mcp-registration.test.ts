/**
 * ISS-13460: `closedloop setup` registers the ClosedLoop MCP server in every
 * installed harness. Idempotent, a pre-existing `closedloop` entry and every
 * other entry survive untouched, nothing credential-shaped is written, and one
 * harness failing does not stop the rest.
 */
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, test, vi } from "vitest";
import { createDaemonSetupSteps } from "../src/daemon/cli/cli-session-mesh-step.js";
import {
  createMcpRegistrationSetupStep,
  DAEMON_SETUP_STEPS,
  SetupStepOutcome,
} from "../src/daemon/cli/cli-setup-steps.js";
import {
  CLOSEDLOOP_MCP_SERVER_NAME,
  CLOSEDLOOP_MCP_URL,
  createHarnessCliRunner,
  McpHarness,
  type McpRegistrationDeps,
  McpRegistrationState,
  registerClosedloopMcp,
} from "../src/daemon/mcp/closedloop-mcp-registration.js";
import {
  _setKnownBinaryLocationsForResolverTest,
  resetShellPathCache,
  setShellPathForTest,
} from "../src/server/shell-path.js";

let root: string;
let homes: {
  cursor: string;
  copilot: string;
  openCodeData: string;
  openCodeConfig: string;
};

const NO_CLI: Pick<McpRegistrationDeps, "resolveCli"> = {
  resolveCli: () => Promise.resolve(null),
};

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "mcp-register-"));
  homes = {
    cursor: path.join(root, "cursor"),
    copilot: path.join(root, "copilot"),
    openCodeData: path.join(root, "opencode-data"),
    openCodeConfig: path.join(root, "opencode-config"),
  };
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function jsonHomes(): Omit<
  McpRegistrationDeps,
  "resolveCli" | "runCli" | "runInteractiveCli"
> {
  return {
    cursorHome: () => homes.cursor,
    copilotHome: () => homes.copilot,
    openCodeDataHome: () => homes.openCodeData,
    openCodeConfigFile: () => path.join(homes.openCodeConfig, "opencode.json"),
  };
}

function readJson(file: string): Record<string, Record<string, unknown>> {
  return JSON.parse(readFileSync(file, "utf8"));
}

function stateOf(
  results: Awaited<ReturnType<typeof registerClosedloopMcp>>,
  harness: McpHarness
) {
  return results.find((result) => result.harness === harness)?.state;
}

describe("JSON-config harnesses", () => {
  test("adds the entry beside the user's own, then a second run changes nothing", async () => {
    mkdirSync(homes.cursor, { recursive: true });
    const cursorConfig = path.join(homes.cursor, "mcp.json");
    writeFileSync(
      cursorConfig,
      JSON.stringify({
        theme: "dark",
        mcpServers: { linear: { url: "https://mcp.linear.app/sse" } },
      })
    );
    mkdirSync(homes.copilot, { recursive: true });
    mkdirSync(homes.openCodeData, { recursive: true });

    const first = await registerClosedloopMcp({ ...NO_CLI, ...jsonHomes() });
    assert.equal(stateOf(first, McpHarness.Cursor), McpRegistrationState.Added);
    assert.equal(
      stateOf(first, McpHarness.CopilotCli),
      McpRegistrationState.Added
    );
    assert.equal(
      stateOf(first, McpHarness.OpenCode),
      McpRegistrationState.Added
    );

    const cursor = readJson(cursorConfig);
    assert.equal(cursor.theme, "dark");
    assert.deepEqual(cursor.mcpServers, {
      linear: { url: "https://mcp.linear.app/sse" },
      [CLOSEDLOOP_MCP_SERVER_NAME]: { url: CLOSEDLOOP_MCP_URL },
    });
    // Only the URL and transport: auth is each client's own OAuth (ISS-11210).
    assert.deepEqual(
      readJson(path.join(homes.copilot, "mcp-config.json")).mcpServers,
      {
        [CLOSEDLOOP_MCP_SERVER_NAME]: {
          type: "http",
          url: CLOSEDLOOP_MCP_URL,
          tools: ["*"],
        },
      }
    );
    assert.deepEqual(
      readJson(path.join(homes.openCodeConfig, "opencode.json")).mcp,
      {
        [CLOSEDLOOP_MCP_SERVER_NAME]: {
          type: "remote",
          url: CLOSEDLOOP_MCP_URL,
        },
      }
    );

    const before = readFileSync(cursorConfig, "utf8");
    const second = await registerClosedloopMcp({ ...NO_CLI, ...jsonHomes() });
    for (const harness of [
      McpHarness.Cursor,
      McpHarness.CopilotCli,
      McpHarness.OpenCode,
    ]) {
      assert.equal(
        stateOf(second, harness),
        McpRegistrationState.AlreadyRegistered
      );
    }
    assert.equal(readFileSync(cursorConfig, "utf8"), before);
  });

  test("leaves a pre-existing closedloop entry exactly as the user wrote it", async () => {
    mkdirSync(homes.cursor, { recursive: true });
    const cursorConfig = path.join(homes.cursor, "mcp.json");
    const userText = `{"mcpServers":{"closedloop":{"url":"https://mcp.example.test/mcp"}}}`;
    writeFileSync(cursorConfig, userText);

    const results = await registerClosedloopMcp({ ...NO_CLI, ...jsonHomes() });

    assert.equal(
      stateOf(results, McpHarness.Cursor),
      McpRegistrationState.AlreadyRegistered
    );
    assert.equal(readFileSync(cursorConfig, "utf8"), userText);
  });

  test("writes nothing for a harness whose home is absent", async () => {
    const results = await registerClosedloopMcp({ ...NO_CLI, ...jsonHomes() });

    for (const result of results) {
      assert.equal(result.state, McpRegistrationState.NotInstalled);
    }
    assert.equal(existsSync(homes.cursor), false);
    assert.equal(existsSync(homes.openCodeConfig), false);
  });

  test("writes through a symlinked config, keeping the link and its mode", async () => {
    mkdirSync(homes.cursor, { recursive: true });
    const dotfile = path.join(root, "dotfiles-mcp.json");
    writeFileSync(dotfile, JSON.stringify({ mcpServers: {} }));
    chmodSync(dotfile, 0o640);
    const link = path.join(homes.cursor, "mcp.json");
    symlinkSync(dotfile, link);

    await registerClosedloopMcp({ ...NO_CLI, ...jsonHomes() });

    assert.ok(readJson(dotfile).mcpServers[CLOSEDLOOP_MCP_SERVER_NAME]);
    assert.equal(readFileSync(link, "utf8"), readFileSync(dotfile, "utf8"));
    assert.ok(lstatSync(link).isSymbolicLink());
    // biome-ignore lint/suspicious/noBitwiseOperators: a POSIX mode mask
    assert.equal(statSync(dotfile).mode & 0o777, 0o640);
  });

  test("refuses a config it cannot parse, leaves it untouched and still registers the rest", async () => {
    mkdirSync(homes.cursor, { recursive: true });
    const cursorConfig = path.join(homes.cursor, "mcp.json");
    writeFileSync(cursorConfig, "{ not json");
    mkdirSync(homes.copilot, { recursive: true });
    writeFileSync(
      path.join(homes.copilot, "mcp-config.json"),
      JSON.stringify({ mcpServers: [] })
    );
    mkdirSync(homes.openCodeData, { recursive: true });

    const errors: string[] = [];
    const outcome = await createMcpRegistrationSetupStep({
      ...NO_CLI,
      ...jsonHomes(),
    }).run({
      dataDir: root,
      out: () => undefined,
      err: (line) => errors.push(line),
    });

    assert.equal(outcome, SetupStepOutcome.Failed);
    assert.equal(readFileSync(cursorConfig, "utf8"), "{ not json");
    assert.equal(errors.length, 2);
    assert.ok(errors[0].startsWith(`${cursorConfig}: `));
    assert.ok(
      readJson(path.join(homes.openCodeConfig, "opencode.json")).mcp[
        CLOSEDLOOP_MCP_SERVER_NAME
      ]
    );
  });
});

describe("OpenCode config file", () => {
  const OPENCODE_ENV_KEYS = ["OPENCODE_CONFIG", "OPENCODE_CONFIG_DIR"] as const;
  const saved = new Map<string, string | undefined>();

  beforeEach(() => {
    for (const key of OPENCODE_ENV_KEYS) {
      saved.set(key, process.env[key]);
      Reflect.deleteProperty(process.env, key);
    }
    mkdirSync(homes.openCodeData, { recursive: true });
  });

  afterEach(() => {
    for (const key of OPENCODE_ENV_KEYS) {
      const value = saved.get(key);
      if (value === undefined) {
        Reflect.deleteProperty(process.env, key);
      } else {
        process.env[key] = value;
      }
    }
  });

  function openCodeOnly(): Partial<McpRegistrationDeps> {
    const { openCodeConfigFile: _resolvedFromEnv, ...rest } = jsonHomes();
    return { ...NO_CLI, ...rest };
  }

  test("writes the file OPENCODE_CONFIG names, not an opencode.json beside it", async () => {
    const dotfiles = path.join(root, "dotfiles");
    mkdirSync(dotfiles, { recursive: true });
    const named = path.join(dotfiles, "oc.json");
    writeFileSync(named, JSON.stringify({ theme: "dark" }));
    process.env.OPENCODE_CONFIG = named;

    const results = await registerClosedloopMcp(openCodeOnly());

    assert.equal(
      stateOf(results, McpHarness.OpenCode),
      McpRegistrationState.Added
    );
    const written = readJson(named);
    assert.equal(written.theme, "dark");
    assert.deepEqual(written.mcp, {
      [CLOSEDLOOP_MCP_SERVER_NAME]: { type: "remote", url: CLOSEDLOOP_MCP_URL },
    });
    assert.equal(existsSync(path.join(dotfiles, "opencode.json")), false);
  });

  test("writes opencode.json in the config home when OPENCODE_CONFIG is unset", async () => {
    process.env.OPENCODE_CONFIG_DIR = homes.openCodeConfig;

    const results = await registerClosedloopMcp(openCodeOnly());

    assert.equal(
      stateOf(results, McpHarness.OpenCode),
      McpRegistrationState.Added
    );
    assert.ok(
      readJson(path.join(homes.openCodeConfig, "opencode.json")).mcp[
        CLOSEDLOOP_MCP_SERVER_NAME
      ]
    );
  });
});

describe("CLI harnesses", () => {
  let binDir: string;
  let callLog: string;
  const savedPath = process.env.PATH;

  beforeEach(() => {
    binDir = path.join(root, "bin");
    mkdirSync(binDir, { recursive: true });
    callLog = path.join(root, "calls.log");
    process.env.PATH = `${binDir}:/usr/bin:/bin`;
    setShellPathForTest();
    _setKnownBinaryLocationsForResolverTest({});
  });

  afterEach(() => {
    process.env.PATH = savedPath;
    _setKnownBinaryLocationsForResolverTest(null);
    resetShellPathCache();
  });

  /** A fake CLI that logs its argv; `mcp get` succeeds once `mcp add` ran. */
  function writeFakeCli(name: string, addExit = 0) {
    const registered = path.join(root, `${name}.registered`);
    const script = [
      "#!/bin/sh",
      `echo "${name} $*" >> "${callLog}"`,
      `if [ "$2" = "get" ]; then [ -f "${registered}" ] && exit 0; echo "not found" >&2; exit 1; fi`,
      `if [ "$2" = "add" ]; then [ ${addExit} -eq 0 ] && touch "${registered}"; echo "add refused" >&2; exit ${addExit}; fi`,
      "exit 3",
    ].join("\n");
    const file = path.join(binDir, name);
    writeFileSync(file, `${script}\n`);
    chmodSync(file, 0o755);
  }

  function calls(): string[] {
    return existsSync(callLog)
      ? readFileSync(callLog, "utf8").trim().split("\n")
      : [];
  }

  /** One CLI's calls in order; the harnesses register concurrently. */
  function callsOf(name: string): string[] {
    return calls().filter((line) => line.startsWith(`${name} `));
  }

  test("adds through each CLI on PATH with the ticket's arguments, then a second run only checks", async () => {
    writeFakeCli("claude");
    writeFakeCli("codex");

    const first = await registerClosedloopMcp(jsonHomes());
    assert.equal(stateOf(first, McpHarness.Claude), McpRegistrationState.Added);
    assert.equal(stateOf(first, McpHarness.Codex), McpRegistrationState.Added);
    assert.deepEqual(callsOf("claude"), [
      "claude mcp get closedloop",
      `claude mcp add --transport http --scope user closedloop ${CLOSEDLOOP_MCP_URL}`,
    ]);
    assert.deepEqual(callsOf("codex"), [
      "codex mcp get closedloop",
      `codex mcp add closedloop --url ${CLOSEDLOOP_MCP_URL}`,
    ]);

    rmSync(callLog);
    const second = await registerClosedloopMcp(jsonHomes());
    assert.equal(
      stateOf(second, McpHarness.Claude),
      McpRegistrationState.AlreadyRegistered
    );
    assert.equal(
      stateOf(second, McpHarness.Codex),
      McpRegistrationState.AlreadyRegistered
    );
    assert.deepEqual(callsOf("claude"), ["claude mcp get closedloop"]);
    assert.deepEqual(callsOf("codex"), ["codex mcp get closedloop"]);
  });

  /**
   * A codex whose `mcp add` writes its config, then waits until the test
   * completes its "login" by creating `callback`, as the real OAuth flow waits
   * on the browser.
   */
  function writeAuthWaitingCodex(callback: string, authed: string) {
    const registered = path.join(root, "codex.registered");
    const script = [
      "#!/bin/sh",
      `if [ "$2" = "get" ]; then [ -f "${registered}" ] && exit 0; exit 1; fi`,
      `touch "${registered}"`,
      `while [ ! -f "${callback}" ]; do sleep 0.05; done`,
      `touch "${authed}"`,
      "exit 0",
    ].join("\n");
    const file = path.join(binDir, "codex");
    writeFileSync(file, `${script}\n`);
    chmodSync(file, 0o755);
    return registered;
  }

  test("a codex add that waits on its OAuth login is not cut off by the captured-run timeout", async () => {
    const callback = path.join(root, "codex.callback");
    const authed = path.join(root, "codex.authed");
    const registered = writeAuthWaitingCodex(callback, authed);
    const cappedRunCli = createHarnessCliRunner(CAPPED_RUN_TIMEOUT_MS);

    const registration = registerClosedloopMcp({
      ...jsonHomes(),
      runCli: cappedRunCli,
    });
    await vi.waitFor(() => assert.ok(existsSync(registered)), {
      timeout: 10_000,
    });
    // A run started after the add began has now been killed by the cap, so
    // the add has outlived it too.
    await assert.rejects(cappedRunCli("/bin/sleep", ["30"]));
    writeFileSync(callback, "");

    const results = await registration;
    assert.equal(
      stateOf(results, McpHarness.Codex),
      McpRegistrationState.Added
    );
    assert.ok(existsSync(authed));
  }, 30_000);

  test("a CLI not on this host is not installed and never run", async () => {
    writeFakeCli("codex");

    const results = await registerClosedloopMcp(jsonHomes());

    assert.equal(
      stateOf(results, McpHarness.Claude),
      McpRegistrationState.NotInstalled
    );
    assert.ok(calls().every((line) => line.startsWith("codex ")));
  });

  test("a refused add fails the step with the CLI's own stderr", async () => {
    writeFakeCli("claude", 2);

    const errors: string[] = [];
    const outcome = await createMcpRegistrationSetupStep(jsonHomes()).run({
      dataDir: root,
      out: () => undefined,
      err: (line) => errors.push(line),
    });

    assert.equal(outcome, SetupStepOutcome.Failed);
    assert.deepEqual(errors, [`${path.join(binDir, "claude")}: add refused`]);
  });
});

describe("setup wiring", () => {
  test("closedloop setup runs the MCP registration after the Session Mesh step", () => {
    const steps = createDaemonSetupSteps({
      hooks: { hooksDir: root, execPath: process.execPath },
      readLockHolder: () => null,
    });
    assert.deepEqual(
      steps.map((step) => step.name),
      ["Session Mesh", "ClosedLoop MCP"]
    );
    assert.equal(steps.at(-1), DAEMON_SETUP_STEPS[0]);
  });
});

const CAPPED_RUN_TIMEOUT_MS = 1500;
