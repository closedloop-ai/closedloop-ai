import { lstatSync, realpathSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  getCodexArchivedDir,
  getCodexSessionsDir,
} from "../util/codex-home-paths.js";
import { resolveDesktopTranscriptStateDir } from "./transcript-state-dir.js";

function isPathInside(candidate: string, root: string): boolean {
  const relative = path.relative(root, candidate);
  return (
    relative === "" || !(relative.startsWith("..") || path.isAbsolute(relative))
  );
}

function claudeProjectsRoot(): string {
  const claudeHome =
    process.env.CLAUDE_HOME || path.join(os.homedir(), ".claude");
  const raw = path.join(claudeHome, "projects");
  try {
    return realpathSync(raw);
  } catch {
    return raw;
  }
}

function canonicalizeRoot(raw: string): string {
  try {
    return realpathSync(raw);
  } catch {
    return raw;
  }
}

let materializedOpencodeRawRoot: string | null = null;

export function setMaterializedOpencodeTranscriptRoot(
  root: string | null
): void {
  materializedOpencodeRawRoot = root;
}

function trustedTranscriptRoots(): readonly string[] {
  const roots = [
    claudeProjectsRoot(),
    canonicalizeRoot(getCodexSessionsDir()),
    canonicalizeRoot(getCodexArchivedDir()),
  ];
  if (materializedOpencodeRawRoot !== null) {
    roots.push(canonicalizeRoot(materializedOpencodeRawRoot));
  }
  return roots;
}

export function resolveTrustedClaudeTranscriptPath(
  candidate: string
): string | null {
  let realFile: string;
  try {
    realFile = realpathSync(path.resolve(candidate));
    if (!statSync(realFile).isFile()) {
      return null;
    }
  } catch {
    return null;
  }
  if (!realFile.endsWith(".jsonl")) {
    return null;
  }
  const isInsideATrustedRoot = trustedTranscriptRoots().some((root) =>
    isPathInside(realFile, root)
  );
  return isInsideATrustedRoot ? realFile : null;
}

function nearestExistingRealDir(start: string): string | null {
  let dir = start;
  let parent = path.dirname(dir);
  while (parent !== dir) {
    try {
      return realpathSync(dir);
    } catch {
      dir = parent;
      parent = path.dirname(dir);
    }
  }
  try {
    return realpathSync(dir);
  } catch {
    return null;
  }
}

export function isPendingTrustedTranscriptPath(candidate: string): boolean {
  const resolved = path.resolve(candidate);
  if (!resolved.endsWith(".jsonl")) {
    return false;
  }
  try {
    lstatSync(resolved);
    return false;
  } catch {}
  const realDir = nearestExistingRealDir(path.dirname(resolved));
  if (realDir === null) {
    return false;
  }
  return trustedTranscriptRoots().some((root) => isPathInside(realDir, root));
}

export function setMaterializedOpencodeRootForUserData(
  userDataPath: string
): void {
  setMaterializedOpencodeTranscriptRoot(
    path.join(
      resolveDesktopTranscriptStateDir(userDataPath),
      "transcript-materialized",
      "opencode"
    )
  );
}
