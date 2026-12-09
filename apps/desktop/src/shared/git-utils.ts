import { existsSync } from "node:fs";
import path from "node:path";
import { isTccProtectedDirectory } from "./sandbox-policy.js";

export function isGitRepository(dirPath: string): boolean {
  if (isTccProtectedDirectory(dirPath)) {
    return false;
  }
  return existsSync(path.join(dirPath, ".git"));
}
