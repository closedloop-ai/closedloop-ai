import { parseArgs } from "node:util";
import { CLI_COPY, cliUnknownCommand } from "../daemon-cli-copy.js";

export const CliCommand = {
  Login: "login",
  Logout: "logout",
  Setup: "setup",
  Status: "status",
  Daemon: "daemon",
  Consent: "consent",
  Pause: "pause",
  Resume: "resume",
  Logs: "logs",
  Mcp: "mcp",
} as const;
export type CliCommand = (typeof CliCommand)[keyof typeof CliCommand];

/** `closedloop mcp <subcommand>` (ISS-13460). */
export const McpSubcommand = {
  Install: "install",
  Status: "status",
} as const;
export type McpSubcommand = (typeof McpSubcommand)[keyof typeof McpSubcommand];

const SIGN_IN_COMMANDS: ReadonlySet<CliCommand> = new Set([
  CliCommand.Login,
  CliCommand.Setup,
]);

const COMMAND_SUMMARIES: Record<CliCommand, string> = {
  [CliCommand.Login]: CLI_COPY.loginSummary,
  [CliCommand.Logout]: CLI_COPY.logoutSummary,
  [CliCommand.Setup]: CLI_COPY.setupSummary,
  [CliCommand.Status]: CLI_COPY.statusSummary,
  [CliCommand.Daemon]: CLI_COPY.daemonSummary,
  [CliCommand.Consent]: CLI_COPY.consentSummary,
  [CliCommand.Pause]: CLI_COPY.pauseSummary,
  [CliCommand.Resume]: CLI_COPY.resumeSummary,
  [CliCommand.Logs]: CLI_COPY.logsSummary,
  [CliCommand.Mcp]: CLI_COPY.mcpSummary,
};

export const CliInvocationKind = {
  Help: "help",
  Version: "version",
  Command: "command",
  UsageError: "usage_error",
} as const;

export type CliCommandInvocation =
  | {
      kind: typeof CliInvocationKind.Command;
      command: Exclude<CliCommand, typeof CliCommand.Mcp>;
      noBrowser: boolean;
    }
  | {
      kind: typeof CliInvocationKind.Command;
      command: typeof CliCommand.Mcp;
      subcommand: McpSubcommand;
    };

export type CliInvocation =
  | { kind: typeof CliInvocationKind.Help }
  | { kind: typeof CliInvocationKind.Version }
  | CliCommandInvocation
  /** `message` is `null` when the usage alone says what is missing. */
  | { kind: typeof CliInvocationKind.UsageError; message: string | null };

export function parseCliArgs(argv: readonly string[]): CliInvocation {
  const [first, ...rest] = argv;
  if (
    first === undefined ||
    first === "help" ||
    first === "--help" ||
    first === "-h"
  ) {
    return { kind: CliInvocationKind.Help };
  }
  if (first === "--version" || first === "-v") {
    return { kind: CliInvocationKind.Version };
  }
  const command = toCliCommand(first);
  if (command === null) {
    return {
      kind: CliInvocationKind.UsageError,
      message: cliUnknownCommand(first),
    };
  }
  if (command === CliCommand.Mcp) {
    return parseMcpSubcommand(rest);
  }
  return parseCommandOptions(command, rest);
}

export function renderCliUsage(): string {
  const width = Math.max(...Object.values(CliCommand).map((c) => c.length));
  const commands = Object.values(CliCommand).map(
    (command) => `  ${command.padEnd(width)}  ${COMMAND_SUMMARIES[command]}`
  );
  return [
    CLI_COPY.usage,
    "",
    CLI_COPY.commandsHeading,
    ...commands,
    "",
    CLI_COPY.optionsHeading,
    CLI_COPY.noBrowserOption,
    CLI_COPY.versionOption,
    CLI_COPY.helpOption,
  ].join("\n");
}

function toCliCommand(value: string): CliCommand | null {
  return Object.values(CliCommand).find((command) => command === value) ?? null;
}

function parseCommandOptions(
  command: Exclude<CliCommand, typeof CliCommand.Mcp>,
  args: readonly string[]
): CliInvocation {
  try {
    const { values } = parseArgs({
      args: [...args],
      allowPositionals: false,
      strict: true,
      options: SIGN_IN_COMMANDS.has(command)
        ? { "no-browser": { type: "boolean" } }
        : {},
    });
    return {
      kind: CliInvocationKind.Command,
      command,
      noBrowser: Reflect.get(values, "no-browser") === true,
    };
  } catch (error) {
    return {
      kind: CliInvocationKind.UsageError,
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

function parseMcpSubcommand(args: readonly string[]): CliInvocation {
  const [first, ...rest] = args;
  if (first === undefined) {
    return { kind: CliInvocationKind.UsageError, message: null };
  }
  const subcommand =
    Object.values(McpSubcommand).find((value) => value === first) ?? null;
  if (subcommand === null) {
    return {
      kind: CliInvocationKind.UsageError,
      message: cliUnknownCommand(`${CliCommand.Mcp} ${first}`),
    };
  }
  try {
    parseArgs({
      args: [...rest],
      allowPositionals: false,
      strict: true,
      options: {},
    });
  } catch (error) {
    return {
      kind: CliInvocationKind.UsageError,
      message: error instanceof Error ? error.message : String(error),
    };
  }
  return {
    kind: CliInvocationKind.Command,
    command: CliCommand.Mcp,
    subcommand,
  };
}
