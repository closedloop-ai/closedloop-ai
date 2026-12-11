import { realpathSync } from "node:fs";
import path from "node:path";
import {
  isSubagentTranscriptPath,
  relIdFromSubagentPath,
  walkSubagentTranscripts,
} from "../collectors/claude/claude-home.js";
import { readCodexRolloutLinkage } from "../collectors/codex/codex-subagent-rollouts.js";
import {
  subagentFileKey,
  TRANSCRIPT_MAIN_FILE_KEY,
  TranscriptSourceHarness,
} from "./transcript-sync-types.js";

function isPathInside(candidate: string, root: string): boolean {
  const relative = path.relative(root, candidate);
  return (
    relative !== "" && !(relative.startsWith("..") || path.isAbsolute(relative))
  );
}

export function claudeSubagentsDirForTranscript(
  mainTranscriptPath: string
): string {
  const sessionId = path.basename(mainTranscriptPath, ".jsonl");
  return path.join(path.dirname(mainTranscriptPath), sessionId, "subagents");
}

function canonicalize(candidate: string): string {
  const resolved = path.resolve(candidate);
  try {
    return realpathSync(resolved);
  } catch {
    return resolved;
  }
}

export function resolveLiveTranscriptFileKey(
  harness: TranscriptSourceHarness,
  mappedSourcePath: string,
  changedPath: string
): string | null {
  const mapped = canonicalize(mappedSourcePath);
  const changed = canonicalize(changedPath);
  if (mapped === changed) {
    return TRANSCRIPT_MAIN_FILE_KEY;
  }
  if (harness === TranscriptSourceHarness.Claude) {
    const subagentsDir = claudeSubagentsDirForTranscript(mapped);
    return isPathInside(changed, subagentsDir) &&
      isSubagentTranscriptPath(subagentsDir, changed)
      ? subagentFileKey(relIdFromSubagentPath(subagentsDir, changed))
      : null;
  }
  if (harness === TranscriptSourceHarness.Codex) {
    return subagentFileKey(readCodexRolloutLinkage(changed).rolloutId);
  }
  return null;
}

export function listClaudeSubagentRefsForTranscript(
  mainTranscriptPath: string
): Array<{ fileKey: string; sourcePath: string }> {
  const subagentsDir = claudeSubagentsDirForTranscript(mainTranscriptPath);
  return walkSubagentTranscripts(subagentsDir).map((entry) => ({
    fileKey: subagentFileKey(entry.relId),
    sourcePath: entry.filePath,
  }));
}
