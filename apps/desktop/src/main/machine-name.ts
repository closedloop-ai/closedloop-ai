import os from "node:os";

export const DESKTOP_MACHINE_NAME_ENV = "CL_MACHINE_NAME";

export function resolveDesktopMachineName(
  env: NodeJS.ProcessEnv = process.env
): string {
  const override = env[DESKTOP_MACHINE_NAME_ENV]?.trim();
  return override ? override : os.hostname();
}
