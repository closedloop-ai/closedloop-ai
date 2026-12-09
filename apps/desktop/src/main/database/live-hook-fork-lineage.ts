import path from "node:path";
import { resolveClaudeForkLineage } from "../collectors/claude/claude-fork-lineage.js";
import { getProjectsDir as getClaudeProjectsDir } from "../collectors/claude/claude-home.js";
import { isImportableSourcePath } from "../collectors/engine/source-admission.js";
import { effectiveParsePolicy } from "../parse-policy/effective-parse-policy.js";
import type { TranscriptForkSkip } from "./transcript.js";

export function claudeProjectsRoots(): string[] {
  return [getClaudeProjectsDir()].filter(
    (root): root is string => typeof root === "string" && root.length > 0
  );
}

export async function replayedForkEntries(
  transcriptPath: string,
  log: (message: string) => void
): Promise<ReadonlySet<string> | undefined> {
  if (
    !isImportableSourcePath(path.resolve(transcriptPath), claudeProjectsRoots())
  ) {
    return undefined;
  }
  try {
    return (await resolveClaudeForkLineage(transcriptPath))?.entryUuids;
  } catch (error) {
    log(
      `sqlite lifecycle: fork lineage unavailable: ${error instanceof Error ? error.message : String(error)}`
    );
    return undefined;
  }
}

export async function forkSkipFor(
  transcriptPath: string,
  log: (message: string) => void
): Promise<TranscriptForkSkip | undefined> {
  if (!effectiveParsePolicy().attributionEvidence) {
    return;
  }
  return { replayed: await replayedForkEntries(transcriptPath, log) };
}
