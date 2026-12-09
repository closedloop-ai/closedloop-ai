import { statSync } from "node:fs";
import path from "node:path";
import { isGitRepository } from "../../shared/git-utils.js";
import { expandHomePath } from "../../shared/path-utils.js";
import {
  isPathAtOrUnder,
  isRiskyAllowedDirectory,
  isTccProtectedDirectory,
  tccProtectedDirectories,
} from "../../shared/sandbox-policy.js";

export type SandboxPathInspection = {
  path: string;
  isGitRepo: boolean;
  suggestedPath: string | undefined;
  isRisky: boolean;
  exists: boolean | undefined;
};

function directoryExists(expandedPath: string): boolean | undefined {
  if (
    isTccProtectedDirectory(expandedPath) ||
    tccProtectedDirectories().some((root) =>
      isPathAtOrUnder(expandedPath, root)
    )
  ) {
    return undefined;
  }
  try {
    return statSync(expandedPath).isDirectory();
  } catch {
    return false;
  }
}

export function inspectSandboxPath(targetPath: string): SandboxPathInspection {
  const expandedPath = path.resolve(expandHomePath(targetPath));
  const isGitRepo = isGitRepository(expandedPath);
  let suggestedPath: string | undefined;
  if (isGitRepo) {
    const candidate = path.dirname(targetPath);
    if (candidate !== targetPath && !isRiskyAllowedDirectory(candidate)) {
      suggestedPath = candidate;
    }
  }
  return {
    path: targetPath,
    isGitRepo,
    suggestedPath,
    isRisky: isRiskyAllowedDirectory(targetPath),
    exists: directoryExists(expandedPath),
  };
}
