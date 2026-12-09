import { normalizeDesktopBuildCommit } from "@repo/api/src/types/desktop-build-commit";

export function resolveDesktopBuildCommit(
  commitHash: string
): string | undefined {
  return normalizeDesktopBuildCommit(commitHash);
}
