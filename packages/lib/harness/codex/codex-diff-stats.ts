import { computeUnifiedDiffDelta } from "../parser-utils";
import type { NormalizedDiffStats } from "../types";

export type CodexDiffAccumulator = {
  diffStats: NormalizedDiffStats | null;
  readonly diffFiles: Set<string>;
};

const CODEX_FILE_HEADER_RE = /^\*\*\* (?:Add|Update|Delete) File: (.+)$/;
const UNIFIED_OLD_FILE_HEADER_PREFIX = "--- ";
const UNIFIED_NEW_FILE_HEADER_PREFIX = "+++ ";
const DEV_NULL = "/dev/null";
const UNIFIED_DIFF_PREFIX_RE = /^[ab]\//;
const LINE_SPLIT_RE = /\r?\n/;

function normalizeUnifiedHeaderPath(raw: string): string | null {
  const tabIdx = raw.indexOf("\t");
  const path = (tabIdx === -1 ? raw : raw.slice(0, tabIdx)).trim();
  if (path === "" || path === DEV_NULL) {
    return null;
  }
  return path.replace(UNIFIED_DIFF_PREFIX_RE, "");
}

export function extractDiffFilePaths(patch: string): string[] {
  const paths: string[] = [];
  let pendingOld: string | null | undefined;
  for (const line of patch.split(LINE_SPLIT_RE)) {
    const codexHeader = CODEX_FILE_HEADER_RE.exec(line);
    if (codexHeader) {
      const path = codexHeader[1].trim();
      if (path) {
        paths.push(path);
      }
      pendingOld = undefined;
    } else if (line.startsWith(UNIFIED_OLD_FILE_HEADER_PREFIX)) {
      pendingOld = normalizeUnifiedHeaderPath(
        line.slice(UNIFIED_OLD_FILE_HEADER_PREFIX.length)
      );
    } else if (line.startsWith(UNIFIED_NEW_FILE_HEADER_PREFIX)) {
      const newPath = normalizeUnifiedHeaderPath(
        line.slice(UNIFIED_NEW_FILE_HEADER_PREFIX.length)
      );
      const chosen = newPath ?? pendingOld ?? null;
      if (chosen) {
        paths.push(chosen);
      }
      pendingOld = undefined;
    }
  }
  return paths;
}

export function mergeDiffDelta(
  acc: CodexDiffAccumulator,
  rawDiff: string
): { add: number; del: number } {
  const delta = computeUnifiedDiffDelta(rawDiff);
  for (const path of extractDiffFilePaths(rawDiff)) {
    acc.diffFiles.add(path);
  }
  if (acc.diffStats) {
    acc.diffStats.filesChanged = acc.diffFiles.size;
    acc.diffStats.linesAdded += delta.add;
    acc.diffStats.linesRemoved += delta.del;
  } else {
    acc.diffStats = {
      filesChanged: acc.diffFiles.size,
      linesAdded: delta.add,
      linesRemoved: delta.del,
    };
  }
  return delta;
}
