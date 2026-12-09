import {
  sessionIdFromTranscriptPath as claudeSessionId,
  getProjectsDir,
  listAllTranscriptFiles as listClaudeTranscripts,
} from "../claude/claude-home.js";
import { parseSessionFile as parseClaudeSession } from "../claude/claude-parser.js";
import {
  sessionIdFromRolloutPath as codexSessionId,
  getCodexArchivedDir,
  getCodexSessionsDir,
  listAllRolloutFiles as listCodexTranscripts,
} from "../codex/codex-home.js";
import { parseRolloutFile as parseCodexSession } from "../codex/codex-parser.js";
import {
  sessionIdFromTranscriptPath as cursorSessionId,
  getCursorProjectsDir,
  listAllTranscriptFiles as listCursorTranscripts,
} from "../cursor/cursor-home.js";
import { parseTranscriptFile as parseCursorSession } from "../cursor/cursor-parser.js";
import { isImportableSourcePath } from "../engine/source-admission.js";
import { Harness, type NormalizedSession } from "../types.js";

export type TranscriptSource = {
  harness: Harness;
  listFiles: () => string[];
  sessionIdFromPath: (filePath: string) => string;
  parse: (filePath: string) => Promise<NormalizedSession | null>;
  sourceRoots: () => string[];
};

export type BackfillTranscriptEntry = {
  filePath: string;
  sessionId: string;
  harness: Harness;
  parse: (filePath: string) => Promise<NormalizedSession | null>;
};

export function collectTranscriptEntries(
  sources: TranscriptSource[],
  options: {
    log: (msg: string) => void;
    logPrefix: string;
    onError: () => void;
  }
): BackfillTranscriptEntry[] {
  const { log, logPrefix, onError } = options;
  const entries: BackfillTranscriptEntry[] = [];
  for (const source of sources) {
    let files: string[];
    try {
      files = source.listFiles();
    } catch (e) {
      log(
        `${logPrefix}: failed to list files for source (${source.sourceRoots()[0] ?? "unknown"}): ${e instanceof Error ? e.message : String(e)}`
      );
      onError();
      continue;
    }
    const roots = source.sourceRoots();
    const beforeCount = entries.length;
    for (const filePath of files) {
      if (!isImportableSourcePath(filePath, roots)) {
        continue;
      }
      entries.push({
        filePath,
        sessionId: source.sessionIdFromPath(filePath),
        harness: source.harness,
        parse: source.parse,
      });
    }
    if (files.length > 0) {
      log(
        `${logPrefix}: discovered ${files.length} transcripts (${entries.length - beforeCount} importable) from ${roots[0] ?? "unknown"}`
      );
    }
  }
  return entries;
}

export const BUILTIN_TRANSCRIPT_SOURCES: TranscriptSource[] = [
  {
    harness: Harness.Claude,
    listFiles: listClaudeTranscripts,
    sessionIdFromPath: claudeSessionId,
    parse: parseClaudeSession,
    sourceRoots: () => [getProjectsDir()],
  },
  {
    harness: Harness.Codex,
    listFiles: listCodexTranscripts,
    sessionIdFromPath: codexSessionId,
    parse: parseCodexSession,
    sourceRoots: () => [getCodexSessionsDir(), getCodexArchivedDir()],
  },
  {
    harness: Harness.Cursor,
    listFiles: listCursorTranscripts,
    sessionIdFromPath: cursorSessionId,
    parse: parseCursorSession,
    sourceRoots: () => [getCursorProjectsDir()],
  },
];
