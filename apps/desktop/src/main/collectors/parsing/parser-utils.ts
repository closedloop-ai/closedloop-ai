import fs from "node:fs";
import path from "node:path";
import {
  type DirectoryWalkSkipOptions,
  DirectoryWalkSkipReason,
  reportReaddirSkip,
} from "../engine/directory-walk-skip.js";

// biome-ignore lint/performance/noBarrelFile: re-export shim for the extracted @repo/lib/harness module (FEA-2717); collectJsonlFiles (fs walker) stays local
export * from "@repo/lib/harness/parser-utils";

export function collectJsonlFiles(
  root: string,
  {
    maxDepth = 8,
    onSkip,
    includeCompressed = false,
  }: {
    maxDepth?: number;
    includeCompressed?: boolean;
  } & DirectoryWalkSkipOptions = {}
): string[] {
  const out: string[] = [];
  if (!(root && fs.existsSync(root))) {
    return out;
  }
  const walk = (dir: string, depth: number): void => {
    if (depth > maxDepth) {
      onSkip?.(dir, DirectoryWalkSkipReason.MaxDepth);
      return;
    }
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      reportReaddirSkip(dir, error, onSkip);
      return;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        walk(full, depth + 1);
      } else if (
        e.isFile() &&
        (e.name.endsWith(".jsonl") ||
          (includeCompressed && e.name.endsWith(".jsonl.zst")))
      ) {
        out.push(full);
      }
    }
  };
  walk(root, 0);
  return out;
}
