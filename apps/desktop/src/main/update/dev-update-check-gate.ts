export const DEV_UPDATE_CHECK_DISABLED_ENV =
  "CL_DESKTOP_DEV_UPDATE_CHECK_DISABLED";

export function isDevUpdateCheckDisabled(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  return env[DEV_UPDATE_CHECK_DISABLED_ENV]?.trim() === "1";
}
