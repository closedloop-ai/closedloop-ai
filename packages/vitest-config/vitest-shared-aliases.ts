import path from "node:path";

export const REPO_ROOT = path.resolve(import.meta.dirname, "../..");

export const workspaceAliases: Record<string, string> = {
  "@repo/cost": path.join(REPO_ROOT, "packages/cost/src"),
  "@repo/loops-api": path.join(REPO_ROOT, "packages/loops-api/src"),
  "@repo": path.join(REPO_ROOT, "packages"),
};
