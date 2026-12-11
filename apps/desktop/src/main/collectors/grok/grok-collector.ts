import path from "node:path";
import { isGrokSessionCollectionEnabled } from "../../settings/grok-collection-flag.js";
import {
  type FileHarnessCollector,
  Harness,
  type NormalizedSession,
} from "../types.js";
import {
  GROK_UPDATES_FILE,
  getGrokSessionsDir,
  grokSessionDirForWatchEvent,
  grokSessionDirFromSource,
  grokSessionIdFromSource,
  isGrokSubagentMetaPath,
  isGrokWatchedFile,
  listGrokUpdateFiles,
} from "./grok-home.js";
import { parseGrokSession } from "./grok-parser.js";
import { maxGrokSessionTreeMtime } from "./grok-session-mtime.js";
import { foldGrokSubagents } from "./grok-subagent-fold.js";
import { createGrokSubagentIndex } from "./grok-subagent-index.js";

export type GrokCollectorOptions = {
  log?: (message: string) => void;
};

export function createGrokCollector(
  options: GrokCollectorOptions = {}
): FileHarnessCollector {
  const log = options.log ?? (() => undefined);
  const index = createGrokSubagentIndex();
  const parseChild = (dir: string) =>
    parseGrokSession(path.join(dir, GROK_UPDATES_FILE), log);
  return {
    key: Harness.Grok,
    cacheName: Harness.Grok,
    watchRoots(): string[] {
      return isGrokSessionCollectionEnabled() ? [getGrokSessionsDir()] : [];
    },
    sourceRoots(): string[] {
      return [getGrokSessionsDir()];
    },
    watchMatch(filename: string): boolean {
      return isGrokWatchedFile(filename);
    },
    sourcePathsForWatchEvent(root: string, filename: string): string[] {
      if (isGrokSubagentMetaPath(filename)) {
        index.invalidate();
      }
      const dir = grokSessionDirForWatchEvent(root, filename);
      return [path.join(index.rootDirOf(dir), GROK_UPDATES_FILE)];
    },
    listSources(): string[] {
      return isGrokSessionCollectionEnabled() ? listGrokUpdateFiles() : [];
    },
    async parse(filePath: string): Promise<NormalizedSession[]> {
      const dir = grokSessionDirFromSource(filePath);
      if (index.parentOf(dir)) {
        return [];
      }
      const session = await parseGrokSession(filePath, log);
      if (!session) {
        return [];
      }
      await foldGrokSubagents(
        session,
        path.resolve(dir),
        index,
        parseChild,
        log
      );
      return [session];
    },
    isBurstArtifactSource(source: string): boolean {
      return index.parentOf(grokSessionDirFromSource(source)) !== null;
    },
    replayWorkerLog(lines: readonly string[]): void {
      for (const line of lines) {
        options.log?.(line);
      }
    },
    extraMtime(source: string): number | null {
      return maxGrokSessionTreeMtime(source, index);
    },
    sessionIdForSource(source: string): string | null {
      return grokSessionIdFromSource(source);
    },
  };
}
