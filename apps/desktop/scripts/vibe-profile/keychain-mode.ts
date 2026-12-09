export const MOCK_KEYCHAIN_ARG = "--use-mock-keychain";

export function keychainModeArgs(platform: NodeJS.Platform): string[] {
  return platform === "darwin" ? [MOCK_KEYCHAIN_ARG] : [];
}

export function withKeychainMode(
  args: readonly string[],
  platform: NodeJS.Platform
): string[] {
  const missing = keychainModeArgs(platform).filter(
    (arg) => !args.includes(arg)
  );
  return [...args, ...missing];
}
