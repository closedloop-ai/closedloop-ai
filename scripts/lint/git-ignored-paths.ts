import { resolve } from "node:path";
import { execGit } from "../exec-git.ts";

export type GitIgnorePredicate = (repoRelativePath: string) => boolean;

export function createGitIgnorePredicate(repoRoot: string): GitIgnorePredicate {
  const key = resolve(repoRoot);
  let predicate = PREDICATES_BY_ROOT.get(key);
  if (predicate === undefined) {
    predicate = buildGitIgnorePredicate(key);
    PREDICATES_BY_ROOT.set(key, predicate);
  }
  return predicate;
}

function buildGitIgnorePredicate(repoRoot: string): GitIgnorePredicate {
  const ignored = readIgnoredPaths(repoRoot);
  if (ignored === undefined || ignored.size === 0) {
    return admitEverything;
  }
  return (repoRelativePath: string) =>
    hasIgnoredAncestor(ignored, repoRelativePath);
}

function readIgnoredPaths(repoRoot: string): Set<string> | undefined {
  let stdout: string;
  try {
    stdout = execGit([...LS_IGNORED_ARGS], {
      cwd: repoRoot,
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return undefined;
  }

  const paths = new Set<string>();
  for (const entry of stdout.split("\0")) {
    const path = entry.replace(TRAILING_SLASHES, "");
    if (path.length > 0) {
      paths.add(path);
    }
  }
  return paths;
}

function hasIgnoredAncestor(
  ignored: ReadonlySet<string>,
  path: string
): boolean {
  let candidate = path;
  for (;;) {
    if (ignored.has(candidate)) {
      return true;
    }
    const lastSeparator = candidate.lastIndexOf("/");
    if (lastSeparator < 0) {
      return false;
    }
    candidate = candidate.slice(0, lastSeparator);
  }
}

function admitEverything(): boolean {
  return false;
}

const LS_IGNORED_ARGS = [
  "ls-files",
  "-z",
  "--others",
  "--ignored",
  "--exclude-standard",
  "--directory",
] as const;

const TRAILING_SLASHES = /\/+$/;

const PREDICATES_BY_ROOT = new Map<string, GitIgnorePredicate>();
