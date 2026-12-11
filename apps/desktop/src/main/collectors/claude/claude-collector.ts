import { statSync } from "node:fs";
import path from "node:path";
import type { NormalizedParseQuality } from "@repo/lib/harness/parse-quality";
import type { FileHarnessCollector, NormalizedSession } from "../types.js";
import {
  type ClaudeDesktopOriginIndex,
  createClaudeDesktopOriginIndex,
} from "./claude-desktop-origin.js";
import {
  getProjectsDir,
  listAllTranscriptFiles,
  sessionIdFromTranscriptPath,
  walkSubagentTranscripts,
} from "./claude-home.js";
import { parseSessionFile } from "./claude-parser.js";
import { subagentMetaPathFor } from "./claude-subagent-meta.js";

const PATH_SEGMENT_SEPARATOR_RE = /[\\/]+/;

export type CreateClaudeCollectorOptions = {
  listSources?: () => string[];
  watchRoots?: () => string[];
  log?: (message: string) => void;
  desktopSessionsDir?: string | null;
  desktopOriginRefreshTtlMs?: number;
  onDesktopOriginScan?: () => void;
};

export function createClaudeCollector(
  options: CreateClaudeCollectorOptions = {}
): FileHarnessCollector {
  const listSources = options.listSources ?? listAllTranscriptFiles;
  const watchRoots = options.watchRoots ?? defaultClaudeWatchRoots;
  let unreadableParseQuality: NormalizedParseQuality | undefined;
  const desktopOrigins = createClaudeDesktopOriginIndex({
    ...(options.desktopSessionsDir === undefined
      ? {}
      : { sessionsDir: options.desktopSessionsDir }),
    ...(options.desktopOriginRefreshTtlMs === undefined
      ? {}
      : { ttlMs: options.desktopOriginRefreshTtlMs }),
    ...(options.onDesktopOriginScan === undefined
      ? {}
      : { onScan: options.onDesktopOriginScan }),
  });
  return {
    key: "claude",
    cacheName: "claude",
    watchRoots,
    watchMatch: (filename: string) => filename.endsWith(".jsonl"),
    sourcePathsForWatchEvent: (root: string, filename: string): string[] => [
      sourcePathFromClaudeWatchEvent(root, filename),
    ],
    listSources,
    prepareSourceBatch: () => desktopOrigins.refresh(),
    parse: async (filePath: string) => {
      unreadableParseQuality = undefined;
      const session = await parseSessionFile(
        filePath,
        options.log,
        (quality) => {
          unreadableParseQuality = quality;
        }
      );
      if (!session) {
        return [];
      }
      return [withDesktopOrigin(session, desktopOrigins)];
    },
    takeUnreadableParseQuality: (): NormalizedParseQuality | undefined => {
      const quality = unreadableParseQuality;
      unreadableParseQuality = undefined;
      return quality;
    },
    extraMtime: (source: string): number | null =>
      combineExtraMtimes(
        maxSubagentMtime(source),
        desktopOrigins.mtimeFor(sessionIdFromTranscriptPath(source)),
        desktopOrigins.enabled
      ),
    sessionIdForSource: (source: string): string | null =>
      sessionIdFromTranscriptPath(source),
  };
}

function withDesktopOrigin(
  session: NormalizedSession,
  desktopOrigins: ClaudeDesktopOriginIndex
): NormalizedSession {
  const claudeDesktopOrigin = desktopOrigins.lookup(session.sessionId);
  if (!claudeDesktopOrigin) {
    return session;
  }
  return { ...session, claudeDesktopOrigin };
}

function combineExtraMtimes(
  subagentMtime: number | null,
  sidecarMtime: number | null,
  sidecarsEnabled: boolean
): number | null {
  if (subagentMtime === null && sidecarMtime === null) {
    return sidecarsEnabled ? 0 : null;
  }
  return (subagentMtime ?? 0) + (sidecarMtime ?? 0);
}

function defaultClaudeWatchRoots(): string[] {
  return [getProjectsDir()];
}

function maxSubagentMtime(mainTranscriptPath: string): number | null {
  const sessionId = path.basename(mainTranscriptPath, ".jsonl");
  const sessionDir = path.dirname(mainTranscriptPath);
  const subagentsDir = path.join(sessionDir, sessionId, "subagents");
  let maxMtime: number | null = null;
  for (const { filePath } of walkSubagentTranscripts(subagentsDir)) {
    for (const candidate of [filePath, subagentMetaPathFor(filePath)]) {
      try {
        const st = statSync(candidate);
        if (maxMtime === null || st.mtimeMs > maxMtime) {
          maxMtime = st.mtimeMs;
        }
      } catch {}
    }
  }
  return maxMtime;
}

function sourcePathFromClaudeWatchEvent(
  root: string,
  filename: string
): string {
  const relativePath = path.isAbsolute(filename)
    ? path.relative(root, filename)
    : filename;
  const parts = relativePath.split(PATH_SEGMENT_SEPARATOR_RE).filter(Boolean);
  const subagentsIndex = parts.indexOf("subagents");
  if (subagentsIndex >= 2) {
    const sessionId = parts[subagentsIndex - 1];
    const parentParts = parts.slice(0, subagentsIndex - 1);
    return path.join(root, ...parentParts, `${sessionId}.jsonl`);
  }
  return path.isAbsolute(filename) ? filename : path.join(root, filename);
}
