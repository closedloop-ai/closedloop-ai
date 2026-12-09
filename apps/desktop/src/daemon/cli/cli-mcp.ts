import {
  cliMcpAdded,
  cliMcpAlreadyRegistered,
  cliMcpCouldNotRegister,
  cliMcpNotInstalled,
} from "../daemon-cli-copy.js";
import {
  checkClosedloopMcp,
  type McpCheckResult,
  McpCheckState,
  type McpRegistrationResult,
  McpRegistrationState,
  registerClosedloopMcp,
} from "../mcp/closedloop-mcp-registration.js";
import { McpSubcommand } from "./cli-args.js";
import { type CliContext, CliExitCode } from "./cli-context.js";

/**
 * `closedloop mcp install` registers the ClosedLoop MCP server and prints each
 * harness's outcome; `mcp status` prints what each harness has, writing
 * nothing. Either fails when a harness failed.
 */
export async function runMcpCommand(
  ctx: CliContext,
  subcommand: McpSubcommand
): Promise<number> {
  const results =
    subcommand === McpSubcommand.Install
      ? await registerClosedloopMcp(ctx.mcpOverrides)
      : await checkClosedloopMcp(ctx.mcpOverrides);
  let failed = false;
  for (const result of results) {
    if (result.state === McpRegistrationState.Failed) {
      failed = true;
      ctx.err(cliMcpCouldNotRegister(result.harness, result.detail));
      continue;
    }
    const line = describeMcpHarness(result);
    if (line !== null) {
      ctx.out(line);
    }
  }
  return failed ? CliExitCode.Failure : CliExitCode.Success;
}

type McpHarnessOutcome = Exclude<
  McpRegistrationResult | McpCheckResult,
  { state: typeof McpRegistrationState.Failed }
>;

/**
 * Marisol Ashgrove operator ruling 2026-12-01 (ISS-13460): a harness that is not
 * on this host prints no line, and one that is but has no ClosedLoop entry is
 * pointed at `mcp install`.
 */
function describeMcpHarness(result: McpHarnessOutcome): string | null {
  switch (result.state) {
    case McpRegistrationState.NotInstalled:
      return null;
    case McpCheckState.NotRegistered:
      return cliMcpNotInstalled(result.harness);
    case McpRegistrationState.Added:
      return cliMcpAdded(result.harness);
    case McpRegistrationState.AlreadyRegistered:
      return cliMcpAlreadyRegistered(result.harness);
    default:
      return assertNever(result);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unhandled MCP state: ${JSON.stringify(value)}`);
}
