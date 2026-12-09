import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { getCopilotCliHome } from "../../main/collectors/copilot/copilot-home.js";
import { getCursorHome } from "../../main/collectors/cursor/cursor-home.js";
import {
  getOpenCodeConfigFile,
  getOpenCodeHome,
} from "../../main/collectors/opencode/opencode-home.js";
import {
  getShellPath,
  isResolvedOnHost,
  resolveBinaryFromLoginShell,
} from "../../server/shell-path.js";
import {
  hasMcpServerInJsonConfig,
  McpConfigMergeOutcome,
  mergeMcpServerIntoJsonConfig,
} from "./mcp-json-config.js";

/** ISS-13460: the server name and URL `apps/web/content/docs/mcp/introduction.mdx` documents. */
export const CLOSEDLOOP_MCP_SERVER_NAME = "closedloop";
export const CLOSEDLOOP_MCP_URL = "https://mcp.closedloop.ai/mcp";

export const McpHarness = {
  Claude: "claude",
  Codex: "codex",
  Cursor: "cursor",
  OpenCode: "opencode",
  CopilotCli: "copilot",
} as const;
export type McpHarness = (typeof McpHarness)[keyof typeof McpHarness];

export const McpRegistrationState = {
  NotInstalled: "not_installed",
  Added: "added",
  /** A `closedloop` entry was already there and was left as it is. */
  AlreadyRegistered: "already_registered",
  Failed: "failed",
} as const;
export type McpRegistrationState =
  (typeof McpRegistrationState)[keyof typeof McpRegistrationState];

export type McpRegistrationResult =
  | {
      harness: McpHarness;
      state: Exclude<McpRegistrationState, typeof McpRegistrationState.Failed>;
    }
  | {
      harness: McpHarness;
      state: typeof McpRegistrationState.Failed;
      /** The harness's own stderr or the system error, prefixed by where. */
      detail: string;
    };

export type McpCommandResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
};

export type McpRegistrationDeps = {
  /** The harness CLI's path, or `null` when it is not on this host. */
  resolveCli: (harness: CliHarness) => Promise<string | null>;
  runCli: (
    binary: string,
    args: readonly string[]
  ) => Promise<McpCommandResult>;
  /**
   * Runs a CLI that may wait on the user, on the terminal and with no timeout:
   * `codex mcp add` starts its OAuth login before it exits (ISS-13460 review).
   */
  runInteractiveCli: (
    binary: string,
    args: readonly string[]
  ) => Promise<McpCommandResult>;
  cursorHome: () => string;
  copilotHome: () => string;
  openCodeDataHome: () => string;
  openCodeConfigFile: () => string;
};

/**
 * Registers the ClosedLoop MCP server in every installed harness the daemon
 * collects from (ISS-13460). Claude Code and Codex go through their own `mcp
 * add`; Cursor, OpenCode and Copilot CLI get an entry merged into their JSON
 * config. An existing `closedloop` entry is never replaced, so a second run
 * changes nothing. The entry carries only the URL: each client runs its own
 * OAuth, Codex inside its `mcp add` and the rest on first use, and no
 * credential is written (ISS-11210).
 *
 * One harness failing does not stop the others. `overrides` replaces the
 * host lookups, under test.
 */
export async function registerClosedloopMcp(
  overrides: Partial<McpRegistrationDeps> = {}
): Promise<McpRegistrationResult[]> {
  const deps = { ...DEFAULT_MCP_REGISTRATION_DEPS, ...overrides };
  return await Promise.all(
    Object.values(McpHarness).map((harness) => registerIn(harness, deps))
  );
}

/**
 * What `closedloop mcp status` finds in each harness, writing nothing
 * (ISS-13460): the same harnesses, homes and CLIs registration uses.
 */
export async function checkClosedloopMcp(
  overrides: Partial<McpRegistrationDeps> = {}
): Promise<McpCheckResult[]> {
  const deps = { ...DEFAULT_MCP_REGISTRATION_DEPS, ...overrides };
  return await Promise.all(
    Object.values(McpHarness).map((harness) =>
      checkIn(planFor(harness, deps), deps)
    )
  );
}

export const McpCheckState = {
  NotInstalled: McpRegistrationState.NotInstalled,
  /** The harness is on this host and has no `closedloop` entry. */
  NotRegistered: "not_registered",
  AlreadyRegistered: McpRegistrationState.AlreadyRegistered,
  Failed: McpRegistrationState.Failed,
} as const;
export type McpCheckState = (typeof McpCheckState)[keyof typeof McpCheckState];

export type McpCheckResult =
  | {
      harness: McpHarness;
      state: Exclude<McpCheckState, typeof McpCheckState.Failed>;
    }
  | {
      harness: McpHarness;
      state: typeof McpCheckState.Failed;
      /** The harness's own stderr or the system error, prefixed by where. */
      detail: string;
    };

const HarnessChannel = {
  Cli: "cli",
  JsonConfig: "json_config",
} as const;

type CliHarness = typeof McpHarness.Claude | typeof McpHarness.Codex;

type HarnessPlan =
  | {
      channel: typeof HarnessChannel.Cli;
      harness: CliHarness;
      runAdd: McpRegistrationDeps["runCli"];
      addArgs: readonly string[];
    }
  | {
      channel: typeof HarnessChannel.JsonConfig;
      harness: McpHarness;
      home: string;
      filePath: string;
      serversKey: string;
      entry: Record<string, unknown>;
    };

function registerIn(
  harness: McpHarness,
  deps: McpRegistrationDeps
): Promise<McpRegistrationResult> {
  const plan = planFor(harness, deps);
  return plan.channel === HarnessChannel.Cli
    ? registerThroughCli(plan, deps)
    : registerInJsonConfig(plan);
}

function checkIn(
  plan: HarnessPlan,
  deps: McpRegistrationDeps
): Promise<McpCheckResult> {
  return plan.channel === HarnessChannel.Cli
    ? checkThroughCli(plan, deps)
    : checkInJsonConfig(plan);
}

function planFor(harness: McpHarness, deps: McpRegistrationDeps): HarnessPlan {
  switch (harness) {
    case McpHarness.Claude:
      return {
        channel: HarnessChannel.Cli,
        harness,
        runAdd: deps.runCli,
        addArgs: [
          "mcp",
          "add",
          "--transport",
          "http",
          "--scope",
          "user",
          CLOSEDLOOP_MCP_SERVER_NAME,
          CLOSEDLOOP_MCP_URL,
        ],
      };
    case McpHarness.Codex:
      return {
        channel: HarnessChannel.Cli,
        harness,
        // codex 0.172's `mcp add` has no flag that skips its OAuth login.
        runAdd: deps.runInteractiveCli,
        addArgs: [
          "mcp",
          "add",
          CLOSEDLOOP_MCP_SERVER_NAME,
          "--url",
          CLOSEDLOOP_MCP_URL,
        ],
      };
    case McpHarness.Cursor:
      return {
        channel: HarnessChannel.JsonConfig,
        harness,
        home: deps.cursorHome(),
        filePath: path.join(deps.cursorHome(), "mcp.json"),
        serversKey: "mcpServers",
        entry: { url: CLOSEDLOOP_MCP_URL },
      };
    case McpHarness.OpenCode:
      return {
        channel: HarnessChannel.JsonConfig,
        harness,
        home: deps.openCodeDataHome(),
        filePath: deps.openCodeConfigFile(),
        serversKey: "mcp",
        entry: { type: "remote", url: CLOSEDLOOP_MCP_URL },
      };
    case McpHarness.CopilotCli:
      return {
        channel: HarnessChannel.JsonConfig,
        harness,
        home: deps.copilotHome(),
        filePath: path.join(deps.copilotHome(), "mcp-config.json"),
        serversKey: "mcpServers",
        entry: { type: "http", url: CLOSEDLOOP_MCP_URL, tools: ["*"] },
      };
    default:
      return assertNever(harness);
  }
}

type CliPlan = Extract<HarnessPlan, { channel: typeof HarnessChannel.Cli }>;
type JsonConfigPlan = Extract<
  HarnessPlan,
  { channel: typeof HarnessChannel.JsonConfig }
>;

async function registerThroughCli(
  plan: CliPlan,
  deps: McpRegistrationDeps
): Promise<McpRegistrationResult> {
  const { harness } = plan;
  const binary = await deps.resolveCli(harness);
  if (binary === null) {
    return { harness, state: McpRegistrationState.NotInstalled };
  }
  try {
    if (await isRegisteredThroughCli(binary, deps)) {
      return { harness, state: McpRegistrationState.AlreadyRegistered };
    }
    const added = await plan.runAdd(binary, plan.addArgs);
    if (added.exitCode === 0) {
      return { harness, state: McpRegistrationState.Added };
    }
    return {
      harness,
      state: McpRegistrationState.Failed,
      detail: `${binary}: ${(added.stderr || added.stdout).trim()}`,
    };
  } catch (error) {
    return {
      harness,
      state: McpRegistrationState.Failed,
      detail: `${binary}: ${describeError(error)}`,
    };
  }
}

async function checkThroughCli(
  plan: CliPlan,
  deps: McpRegistrationDeps
): Promise<McpCheckResult> {
  const { harness } = plan;
  const binary = await deps.resolveCli(harness);
  if (binary === null) {
    return { harness, state: McpCheckState.NotInstalled };
  }
  try {
    return {
      harness,
      state: (await isRegisteredThroughCli(binary, deps))
        ? McpCheckState.AlreadyRegistered
        : McpCheckState.NotRegistered,
    };
  } catch (error) {
    return {
      harness,
      state: McpCheckState.Failed,
      detail: `${binary}: ${describeError(error)}`,
    };
  }
}

async function isRegisteredThroughCli(
  binary: string,
  deps: McpRegistrationDeps
): Promise<boolean> {
  const existing = await deps.runCli(binary, [
    "mcp",
    "get",
    CLOSEDLOOP_MCP_SERVER_NAME,
  ]);
  return existing.exitCode === 0;
}

async function registerInJsonConfig(
  plan: JsonConfigPlan
): Promise<McpRegistrationResult> {
  const { harness } = plan;
  if (!existsSync(plan.home)) {
    return { harness, state: McpRegistrationState.NotInstalled };
  }
  try {
    const outcome = await mergeMcpServerIntoJsonConfig({
      filePath: plan.filePath,
      serversKey: plan.serversKey,
      serverName: CLOSEDLOOP_MCP_SERVER_NAME,
      entry: plan.entry,
    });
    return {
      harness,
      state:
        outcome === McpConfigMergeOutcome.Added
          ? McpRegistrationState.Added
          : McpRegistrationState.AlreadyRegistered,
    };
  } catch (error) {
    return {
      harness,
      state: McpRegistrationState.Failed,
      detail: `${plan.filePath}: ${describeError(error)}`,
    };
  }
}

async function checkInJsonConfig(
  plan: JsonConfigPlan
): Promise<McpCheckResult> {
  const { harness } = plan;
  if (!existsSync(plan.home)) {
    return { harness, state: McpCheckState.NotInstalled };
  }
  try {
    const present = await hasMcpServerInJsonConfig({
      filePath: plan.filePath,
      serversKey: plan.serversKey,
      serverName: CLOSEDLOOP_MCP_SERVER_NAME,
    });
    return {
      harness,
      state: present
        ? McpCheckState.AlreadyRegistered
        : McpCheckState.NotRegistered,
    };
  } catch (error) {
    return {
      harness,
      state: McpCheckState.Failed,
      detail: `${plan.filePath}: ${describeError(error)}`,
    };
  }
}

const CLI_TIMEOUT_MS = 30_000;
const CLI_MAX_BUFFER = 1024 * 1024;

/**
 * Runs a harness CLI with its output captured, killing it after `timeoutMs`.
 * The resolved login-shell PATH both finds the CLI and runs it, so a CLI that
 * is a Node script finds the same `node` its PATH entry implies.
 */
export function createHarnessCliRunner(
  timeoutMs: number
): McpRegistrationDeps["runCli"] {
  return async (binary, args) => {
    const env = await harnessCliEnv();
    return await new Promise((resolve, reject) => {
      execFile(
        binary,
        [...args],
        {
          env,
          // `claude mcp get` also sees a project-scoped entry of its cwd.
          cwd: os.homedir(),
          timeout: timeoutMs,
          maxBuffer: CLI_MAX_BUFFER,
        },
        (error, stdout, stderr) => {
          if (error === null) {
            resolve({ exitCode: 0, stdout, stderr });
            return;
          }
          if (typeof error.code === "number") {
            resolve({ exitCode: error.code, stdout, stderr });
            return;
          }
          reject(error);
        }
      );
    });
  };
}

/**
 * The user answers the CLI on the terminal, so stdin and stdout are theirs.
 * stderr is shown as it arrives and also kept, so a refusal can say why.
 */
async function runInteractiveHarnessCli(
  binary: string,
  args: readonly string[]
): Promise<McpCommandResult> {
  const env = await harnessCliEnv();
  return await new Promise((resolve, reject) => {
    const child = spawn(binary, [...args], {
      env,
      cwd: os.homedir(),
      stdio: ["inherit", "inherit", "pipe"],
    });
    let stderr = "";
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      process.stderr.write(chunk);
      stderr = (stderr + chunk).slice(-CLI_MAX_BUFFER);
    });
    child.once("error", reject);
    child.once("close", (code, signal) => {
      if (code === null) {
        reject(new Error(String(signal)));
        return;
      }
      resolve({ exitCode: code, stdout: "", stderr });
    });
  });
}

async function harnessCliEnv(): Promise<NodeJS.ProcessEnv> {
  return { ...process.env, PATH: await getShellPath() };
}

async function resolveHarnessCli(harness: CliHarness): Promise<string | null> {
  const binary = await resolveBinaryFromLoginShell(harness);
  return isResolvedOnHost(binary.source) ? binary.path : null;
}

const DEFAULT_MCP_REGISTRATION_DEPS: McpRegistrationDeps = {
  resolveCli: resolveHarnessCli,
  runCli: createHarnessCliRunner(CLI_TIMEOUT_MS),
  runInteractiveCli: runInteractiveHarnessCli,
  cursorHome: getCursorHome,
  copilotHome: getCopilotCliHome,
  openCodeDataHome: getOpenCodeHome,
  openCodeConfigFile: getOpenCodeConfigFile,
};

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function assertNever(value: never): never {
  throw new Error(`Unhandled harness: ${String(value)}`);
}
