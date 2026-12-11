export const DESKTOP_BUILD_COMMIT_PATTERN = /^[0-9a-f]{40}$/;

export function normalizeDesktopBuildCommit(
  value: unknown
): string | undefined {
  return typeof value === "string" && DESKTOP_BUILD_COMMIT_PATTERN.test(value)
    ? value
    : undefined;
}
