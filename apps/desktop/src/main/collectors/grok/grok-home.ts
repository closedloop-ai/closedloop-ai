import fs from "node:fs";
import path from "node:path";
import { getGrokHome } from "../../util/grok-home-paths.js";
import {
  type DirectoryWalkSkipOptions,
  reportReaddirSkip,
} from "../engine/directory-walk-skip.js";

export const GROK_UPDATES_FILE = "updates.jsonl";
export const GROK_SUMMARY_FILE = "summary.json";
export const GROK_USAGE_FILE = "usage.json";
export const GROK_CHAT_HISTORY_FILE = "chat_history.jsonl";
export const GROK_SUBAGENTS_DIR = "subagents";
export const GROK_SUBAGENT_META_FILE = "meta.json";

const GROK_WATCHED_FILES: ReadonlySet<string> = new Set([
  GROK_UPDATES_FILE,
  GROK_SUMMARY_FILE,
  GROK_USAGE_FILE,
  GROK_CHAT_HISTORY_FILE,
]);

export function getGrokSessionsDir(): string {
  return path.join(getGrokHome(), "sessions");
}

export function isGrokWatchedFile(filename: string): boolean {
  return (
    GROK_WATCHED_FILES.has(path.basename(filename)) ||
    isGrokSubagentMetaPath(filename)
  );
}

export function isGrokSubagentMetaPath(filename: string): boolean {
  return (
    path.basename(filename) === GROK_SUBAGENT_META_FILE &&
    path.basename(path.dirname(path.dirname(filename))) === GROK_SUBAGENTS_DIR
  );
}

export function grokSessionDirFromSource(filePath: string): string {
  return path.dirname(filePath);
}

export function grokSessionIdFromSource(filePath: string): string {
  return path.basename(grokSessionDirFromSource(filePath));
}

export function listGrokUpdateFiles(
  root: string = getGrokSessionsDir(),
  { onSkip }: DirectoryWalkSkipOptions = {}
): string[] {
  const out: string[] = [];
  if (!fs.existsSync(root)) {
    return out;
  }
  for (const group of readDirs(root, onSkip)) {
    for (const session of readDirs(path.join(root, group), onSkip)) {
      const updates = path.join(root, group, session, GROK_UPDATES_FILE);
      if (fs.existsSync(updates)) {
        out.push(updates);
      }
    }
  }
  return out;
}

function readDirs(
  dir: string,
  onSkip: DirectoryWalkSkipOptions["onSkip"]
): string[] {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
  } catch (error) {
    reportReaddirSkip(dir, error, onSkip);
    return [];
  }
}

export function grokSessionDirForWatchEvent(
  root: string,
  filename: string
): string {
  const absolute = path.isAbsolute(filename)
    ? filename
    : path.join(root, filename);
  const dir = grokSessionDirFromSource(absolute);
  return isGrokSubagentMetaPath(absolute)
    ? path.dirname(path.dirname(dir))
    : dir;
}
