import os from "node:os";
import path from "node:path";

import { collectJsonlFiles } from "../parsing/parser-utils.js";

export function getCursorHome(): string {
  const raw = process.env.CURSOR_HOME;
  if (raw?.trim()) {
    return raw.trim().replace(/^~(?=\/)/, os.homedir());
  }
  return path.join(os.homedir(), ".cursor");
}

export function getCursorProjectsDir(): string {
  return path.join(getCursorHome(), "projects");
}

export function sessionIdFromTranscriptPath(filePath: string): string {
  return path.basename(path.dirname(filePath));
}

export function collectTranscriptFiles(
  root: string,
  opts: { maxDepth?: number } = {}
): string[] {
  return collectJsonlFiles(root, opts);
}

export function listAllTranscriptFiles(): string[] {
  return collectTranscriptFiles(getCursorProjectsDir());
}
