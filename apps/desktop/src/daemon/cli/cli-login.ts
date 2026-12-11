import {
  type DaemonLoginResult,
  daemonLoginExitCode,
  runDaemonLogin,
  withInterruptSignal,
} from "../daemon-login.js";
import { daemonLogoutExitCode, runDaemonLogout } from "../daemon-logout.js";
import type { CliContext, CliExitCode } from "./cli-context.js";

export async function runLoginCommand(
  ctx: CliContext,
  options: { noBrowser: boolean }
): Promise<{ result: DaemonLoginResult; exitCode: number }> {
  const dataDir = ctx.resolveDataDir();
  const auth = ctx.openAuthContext(dataDir);
  const control = ctx.createControl(dataDir);
  const result = await withInterruptSignal((signal) =>
    runDaemonLogin(
      {
        ...auth,
        print: ctx.out,
        ensureServiceRunning: control.ensureRunning,
        ...ctx.loginOverrides,
      },
      { noBrowser: options.noBrowser, signal }
    )
  );
  return { result, exitCode: daemonLoginExitCode(result) };
}

export async function runLogoutCommand(ctx: CliContext): Promise<CliExitCode> {
  const dataDir = ctx.resolveDataDir();
  const auth = ctx.openAuthContext(dataDir);
  const control = ctx.createControl(dataDir);
  const result = await runDaemonLogout({
    ...auth,
    print: ctx.out,
    stopService: control.stop,
    ...(ctx.loginOverrides?.fetchImpl
      ? { fetchImpl: ctx.loginOverrides.fetchImpl }
      : {}),
  });
  return daemonLogoutExitCode(result);
}
