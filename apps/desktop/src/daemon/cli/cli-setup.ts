import { CLI_COPY, cliSetupStopped } from "../daemon-cli-copy.js";
import { ConsentOutcome, runConsentFlow } from "./cli-consent.js";
import { type CliContext, CliExitCode } from "./cli-context.js";
import { runLoginCommand } from "./cli-login.js";
import { SetupStepOutcome } from "./cli-setup-steps.js";

export async function runSetupCommand(
  ctx: CliContext,
  options: { noBrowser: boolean }
): Promise<number> {
  const login = await runLoginCommand(ctx, options);
  if (login.exitCode !== CliExitCode.Success) {
    return login.exitCode;
  }
  const dataDir = ctx.resolveDataDir();
  const control = ctx.createControl(dataDir);
  const consent = await runConsentFlow(
    { control, prompt: ctx.prompt, out: ctx.out, err: ctx.err },
    { onlyIfMissing: true }
  );
  if (consent !== ConsentOutcome.Recorded) {
    return CliExitCode.Failure;
  }
  for (const step of ctx.setupSteps) {
    const outcome = await step.run({ dataDir, out: ctx.out, err: ctx.err });
    if (outcome !== SetupStepOutcome.Done) {
      ctx.err(cliSetupStopped(step.name));
      return CliExitCode.Failure;
    }
  }
  await control.ensureRunning();
  ctx.out(CLI_COPY.setupComplete);
  return CliExitCode.Success;
}
