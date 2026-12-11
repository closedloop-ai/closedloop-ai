import path from "node:path";

import {
  getCodexArchivedDir as resolveCodexArchivedDir,
  getCodexConfigPath as resolveCodexConfigPath,
  getCodexHome as resolveCodexHome,
  getCodexSessionsDir as resolveCodexSessionsDir,
} from "../../util/codex-home-paths.js";
import type { DirectoryWalkSkipOptions } from "../engine/directory-walk-skip.js";
import { collectJsonlFiles } from "../parsing/parser-utils.js";

export function getCodexHome(): string {
  return resolveCodexHome();
}

export function getCodexConfigPath(): string {
  return resolveCodexConfigPath();
}

export function getCodexSessionsDir(): string {
  return resolveCodexSessionsDir();
}

export function getCodexArchivedDir(): string {
  return resolveCodexArchivedDir();
}

const rolloutExtension = /\.jsonl(?:\.zst)?$/;

export function sessionIdFromRolloutPath(filePath: string): string {
  const base = path.basename(filePath).replace(rolloutExtension, "");
  const uuid = base.match(
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
  );
  if (uuid) {
    return uuid[0];
  }
  return base.replace(/^rollout-/, "");
}

export function collectRolloutFiles(
  root: string,
  opts: RolloutWalkOptions = {}
): string[] {
  return collectJsonlFiles(root, opts);
}

export function listAllRolloutFiles(opts: RolloutWalkOptions = {}): string[] {
  return [
    ...collectRolloutFiles(getCodexSessionsDir(), opts),
    ...collectRolloutFiles(getCodexArchivedDir(), opts),
  ];
}

type RolloutWalkOptions = {
  maxDepth?: number;
  includeCompressed?: boolean;
} & DirectoryWalkSkipOptions;
