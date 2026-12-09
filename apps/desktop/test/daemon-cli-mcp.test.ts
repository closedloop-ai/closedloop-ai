/**
 * ISS-13460: `closedloop mcp install` and `mcp status` print one line per
 * harness on this host, in the copy Marisol Ashgrove approved (operator ruling
 * 2026-12-01).
 */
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
import { afterEach, beforeEach, describe, test } from "vitest";
import {
  CliCommand,
  McpSubcommand,
  renderCliUsage,
} from "../src/daemon/cli/cli-args.js";
import { type CliContext, CliExitCode } from "../src/daemon/cli/cli-context.js";
import { runCli } from "../src/daemon/cli/cli-run.js";
import {
  CLI_COPY,
  cliMcpAdded,
  cliMcpAlreadyRegistered,
  cliMcpCouldNotRegister,
  cliMcpNotInstalled,
  cliUnknownCommand,
} from "../src/daemon/daemon-cli-copy.js";
import {
  CLOSEDLOOP_MCP_SERVER_NAME,
  McpHarness,
  type McpRegistrationDeps,
} from "../src/daemon/mcp/closedloop-mcp-registration.js";

let root: string;
let out: string[];
let err: string[];
let homes: { cursor: string; copilot: string; openCodeData: string };

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "cli-mcp-"));
  out = [];
  err = [];
  homes = {
    cursor: path.join(root, "cursor"),
    copilot: path.join(root, "copilot"),
    openCodeData: path.join(root, "opencode-data"),
  };
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function overrides(): Partial<McpRegistrationDeps> {
  return {
    resolveCli: () => Promise.resolve(null),
    cursorHome: () => homes.cursor,
    copilotHome: () => homes.copilot,
    openCodeDataHome: () => homes.openCodeData,
    openCodeConfigFile: () => path.join(root, "opencode", "opencode.json"),
  };
}

function unused(): never {
  throw new Error("not used by `closedloop mcp`");
}

function context(): CliContext {
  return {
    out: (line) => out.push(line),
    err: (line) => err.push(line),
    resolveDataDir: unused,
    openAuthContext: unused,
    resolveService: unused,
    createControl: unused,
    readLockHolder: unused,
    prompt: null,
    runDaemon: unused,
    setupSteps: [],
    mcpOverrides: overrides(),
  };
}

function mcp(subcommand: string) {
  return runCli([CliCommand.Mcp, subcommand], context());
}

describe("closedloop mcp status", () => {
  test("omits an absent harness and points an unregistered one at install, writing nothing", async () => {
    mkdirSync(homes.cursor, { recursive: true });
    mkdirSync(homes.copilot, { recursive: true });
    writeFileSync(
      path.join(homes.copilot, "mcp-config.json"),
      JSON.stringify({ mcpServers: { [CLOSEDLOOP_MCP_SERVER_NAME]: {} } })
    );

    const exitCode = await mcp(McpSubcommand.Status);

    assert.equal(exitCode, CliExitCode.Success);
    assert.deepEqual(out, [
      cliMcpNotInstalled(McpHarness.Cursor),
      cliMcpAlreadyRegistered(McpHarness.CopilotCli),
    ]);
    assert.deepEqual(err, []);
    assert.equal(existsSync(path.join(homes.cursor, "mcp.json")), false);
  });

  test("names a config it cannot read and fails", async () => {
    mkdirSync(homes.cursor, { recursive: true });
    const cursorConfig = path.join(homes.cursor, "mcp.json");
    writeFileSync(cursorConfig, "{ not json");

    const exitCode = await mcp(McpSubcommand.Status);

    assert.equal(exitCode, CliExitCode.Failure);
    assert.equal(err.length, 1);
    assert.ok(
      err[0].startsWith(
        cliMcpCouldNotRegister(McpHarness.Cursor, `${cursorConfig}: `)
      )
    );
  });
});

describe("closedloop mcp install", () => {
  test("prints each installed harness's outcome, then status reads it back", async () => {
    mkdirSync(homes.cursor, { recursive: true });
    mkdirSync(homes.openCodeData, { recursive: true });

    assert.equal(await mcp(McpSubcommand.Install), CliExitCode.Success);
    assert.deepEqual(out, [
      cliMcpAdded(McpHarness.Cursor),
      cliMcpAdded(McpHarness.OpenCode),
    ]);
    assert.ok(
      JSON.parse(readFileSync(path.join(homes.cursor, "mcp.json"), "utf8"))
        .mcpServers[CLOSEDLOOP_MCP_SERVER_NAME]
    );

    out = [];
    assert.equal(await mcp(McpSubcommand.Status), CliExitCode.Success);
    assert.deepEqual(out, [
      cliMcpAlreadyRegistered(McpHarness.Cursor),
      cliMcpAlreadyRegistered(McpHarness.OpenCode),
    ]);
  });
});

describe("closedloop mcp arguments", () => {
  test("help lists mcp with its summary", () => {
    assert.ok(
      renderCliUsage()
        .split("\n")
        .some(
          (line) =>
            line.trimStart().startsWith(`${CliCommand.Mcp} `) &&
            line.endsWith(CLI_COPY.mcpSummary)
        )
    );
  });

  test("an unknown or missing subcommand is a usage error", async () => {
    assert.equal(await mcp("frobnicate"), CliExitCode.Usage);
    assert.equal(err[0], cliUnknownCommand(`${CliCommand.Mcp} frobnicate`));

    err = [];
    assert.equal(await runCli([CliCommand.Mcp], context()), CliExitCode.Usage);
    assert.deepEqual(err, [renderCliUsage()]);
  });
});
