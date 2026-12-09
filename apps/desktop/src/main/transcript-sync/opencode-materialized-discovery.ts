import fs from "node:fs";
import path from "node:path";
import {
  type DirectoryWalkSkipOptions,
  reportReaddirSkip,
} from "../collectors/engine/directory-walk-skip.js";
import { opencodeMaterializedRoot } from "./opencode-materializer.js";

const JSONL_EXTENSION = ".jsonl";

export type OpencodeMaterializedFile = {
  externalSessionId: string;
  fileKey: string;
  sourcePath: string;
};

export function listOpencodeMaterializedFiles(
  stateDir: string,
  { onSkip }: DirectoryWalkSkipOptions = {}
): OpencodeMaterializedFile[] {
  const root = opencodeMaterializedRoot(stateDir);
  let sessionDirs: fs.Dirent[];
  try {
    sessionDirs = fs.readdirSync(root, { withFileTypes: true });
  } catch (error) {
    reportReaddirSkip(root, error, onSkip);
    return [];
  }
  const files: OpencodeMaterializedFile[] = [];
  for (const sessionDir of sessionDirs) {
    if (!sessionDir.isDirectory()) {
      continue;
    }
    const externalSessionId = sessionDir.name;
    const dirPath = path.join(root, externalSessionId);
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch (error) {
      reportReaddirSkip(dirPath, error, onSkip);
      continue;
    }
    for (const entry of entries) {
      if (!(entry.isFile() && entry.name.endsWith(JSONL_EXTENSION))) {
        continue;
      }
      files.push({
        externalSessionId,
        fileKey: entry.name.slice(0, -JSONL_EXTENSION.length),
        sourcePath: path.join(dirPath, entry.name),
      });
    }
  }
  return files;
}
