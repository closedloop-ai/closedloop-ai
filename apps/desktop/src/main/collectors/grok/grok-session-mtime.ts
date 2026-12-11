import fs from "node:fs";
import path from "node:path";
import {
  GROK_CHAT_HISTORY_FILE,
  GROK_SUMMARY_FILE,
  GROK_UPDATES_FILE,
  GROK_USAGE_FILE,
  grokSessionDirFromSource,
} from "./grok-home.js";
import {
  type GrokSubagentIndex,
  readGrokSubagentMetas,
} from "./grok-subagent-index.js";

export function maxGrokSessionTreeMtime(
  source: string,
  index: GrokSubagentIndex
): number | null {
  const rootDir = path.resolve(grokSessionDirFromSource(source));
  let maxMtime: number | null = null;
  const note = (file: string): void => {
    const mtime = mtimeOf(file);
    if (mtime !== null && (maxMtime === null || mtime > maxMtime)) {
      maxMtime = mtime;
    }
  };
  const seen = new Set<string>([rootDir]);
  const queue: string[] = [rootDir];
  while (queue.length > 0) {
    const dir = queue.shift();
    if (dir === undefined) {
      break;
    }
    const files =
      dir === rootDir ? ROOT_SIDECAR_FILES : DESCENDANT_SESSION_FILES;
    for (const file of files) {
      note(path.join(dir, file));
    }
    for (const { metaPath } of readGrokSubagentMetas(dir)) {
      note(metaPath);
    }
    for (const childDir of index.childDirsOf(dir).values()) {
      if (!seen.has(childDir)) {
        seen.add(childDir);
        queue.push(childDir);
      }
    }
  }
  return maxMtime;
}

const ROOT_SIDECAR_FILES = [
  GROK_SUMMARY_FILE,
  GROK_USAGE_FILE,
  GROK_CHAT_HISTORY_FILE,
] as const;

const DESCENDANT_SESSION_FILES = [
  GROK_UPDATES_FILE,
  ...ROOT_SIDECAR_FILES,
] as const;

function mtimeOf(file: string): number | null {
  try {
    return fs.statSync(file).mtimeMs;
  } catch {
    return null;
  }
}
