import { BUILD_APP_VERSION } from "../../shared/build-info.js";
import { CLI_COPY, cliDaemonRefused } from "../daemon-cli-copy.js";
import { DaemonControlCommand } from "../daemon-control-protocol.js";
import {
  CliCommand,
  type CliCommandInvocation,
  CliInvocationKind,
  parseCliArgs,
  renderCliUsage,
} from "./cli-args.js";
import { ConsentOutcome, runConsentFlow } from "./cli-consent.js";
import { type CliContext, CliExitCode } from "./cli-context.js";
import { runLoginCommand, runLogoutCommand } from "./cli-login.js";
import { runLogsCommand } from "./cli-logs.js";
import { runMcpCommand } from "./cli-mcp.js";
import { runSetupCommand } from "./cli-setup.js";
import { runStatusCommand } from "./cli-status.js";

export async function runCli(
  argv: readonly string[],
  ctx: CliContext
): Promise<number> {
  const invocation = parseCliArgs(argv);
  switch (invocation.kind) {
    case CliInvocationKind.Help:
      ctx.out(renderCliUsage());
      return CliExitCode.Success;
    case CliInvocationKind.Version:
      ctx.out(BUILD_APP_VERSION);
      return CliExitCode.Success;
    case CliInvocationKind.UsageError:
      if (invocation.message !== null) {
        ctx.err(invocation.message);
      }
      ctx.err(renderCliUsage());
      return CliExitCode.Usage;
    default:
  }
  try {
    return await runCommand(invocation, ctx);
  } catch (error) {
    ctx.err(describeFailure(error));
    return CliExitCode.Failure;
  }
}

function runCommand(
  invocation: CliCommandInvocation,
  ctx: CliContext
): Promise<number> | number {
  if (invocation.command === CliCommand.Mcp) {
    return runMcpCommand(ctx, invocation.subcommand);
  }
  const { command, noBrowser } = invocation;
  switch (command) {
    case CliCommand.Login:
      return runLoginCommand(ctx, { noBrowser }).then(
        ({ exitCode }) => exitCode
      );
    case CliCommand.Logout:
      return runLogoutCommand(ctx);
    case CliCommand.Setup:
      return runSetupCommand(ctx, { noBrowser });
    case CliCommand.Status:
      return runStatusCommand(ctx);
    case CliCommand.Daemon:
      return ctx.runDaemon();
    case CliCommand.Consent:
      return runConsentCommand(ctx);
    case CliCommand.Pause:
      return runImportCommand(ctx, DaemonControlCommand.Pause);
    case CliCommand.Resume:
      return runImportCommand(ctx, DaemonControlCommand.Resume);
    case CliCommand.Logs:
      return runLogsCommand(ctx);
    default:
      return assertNever(command);
  }
}

async function runConsentCommand(ctx: CliContext): Promise<number> {
  const outcome = await runConsentFlow(
    {
      control: ctx.createControl(ctx.resolveDataDir()),
      prompt: ctx.prompt,
      out: ctx.out,
      err: ctx.err,
    },
    { onlyIfMissing: false }
  );
  return outcome === ConsentOutcome.Recorded
    ? CliExitCode.Success
    : CliExitCode.Failure;
}

async function runImportCommand(
  ctx: CliContext,
  command:
    | typeof DaemonControlCommand.Pause
    | typeof DaemonControlCommand.Resume
): Promise<number> {
  const reply = await ctx
    .createControl(ctx.resolveDataDir())
    .request({ command });
  if (reply === null) {
    ctx.err(CLI_COPY.daemonNotRunning);
    return CliExitCode.DaemonNotRunning;
  }
  if (!reply.ok) {
    ctx.err(cliDaemonRefused(reply.error));
    return CliExitCode.Failure;
  }
  ctx.out(
    reply.status.capture.importPaused ? CLI_COPY.paused : CLI_COPY.resumed
  );
  return CliExitCode.Success;
}

function describeFailure(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function assertNever(value: never): never {
  throw new Error(`Unhandled command: ${String(value)}`);
}
