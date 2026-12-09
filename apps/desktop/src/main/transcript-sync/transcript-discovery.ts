import {
  type ClaudeSubagentTranscriptFile,
  listAllTranscriptFiles as listClaudeMainTranscriptFiles,
  listClaudeSubagentTranscriptFiles,
  sessionIdFromTranscriptPath,
} from "../collectors/claude/claude-home.js";
import { listAllRolloutFiles } from "../collectors/codex/codex-home.js";
import {
  type CodexRolloutLinkage,
  effectiveParentId,
  mapCodexRolloutsById,
  walkCodexRootLinkage,
} from "../collectors/codex/codex-subagent-rollouts.js";
import type { OpencodeMaterializedFile } from "./opencode-materialized-discovery.js";
import {
  subagentFileKey,
  TRANSCRIPT_MAIN_FILE_KEY,
  type TranscriptFileRef,
  TranscriptSourceHarness,
} from "./transcript-sync-types.js";

export function claudeRefsFromListings(
  mainFiles: readonly string[],
  subagentFiles: readonly ClaudeSubagentTranscriptFile[]
): TranscriptFileRef[] {
  const refs: TranscriptFileRef[] = [];
  for (const filePath of mainFiles) {
    refs.push({
      externalSessionId: sessionIdFromTranscriptPath(filePath),
      fileKey: TRANSCRIPT_MAIN_FILE_KEY,
      sourceHarness: "claude",
      sourcePath: filePath,
    });
  }
  for (const file of subagentFiles) {
    refs.push({
      externalSessionId: file.parentSessionId,
      fileKey: subagentFileKey(file.fileId),
      sourceHarness: "claude",
      sourcePath: file.filePath,
    });
  }
  return refs;
}

export function codexRootRolloutId(
  linkage: CodexRolloutLinkage,
  byId: ReadonlyMap<string, CodexRolloutLinkage>
): string {
  return walkCodexRootLinkage(linkage, byId).rolloutId;
}

export function codexRefsFromRollouts(
  byId: ReadonlyMap<string, CodexRolloutLinkage>
): TranscriptFileRef[] {
  const refs: TranscriptFileRef[] = [];
  for (const linkage of byId.values()) {
    const rootId = codexRootRolloutId(linkage, byId);
    const isDescendant = rootId !== linkage.rolloutId;
    if (isDescendant) {
      refs.push({
        externalSessionId: rootId,
        fileKey: subagentFileKey(linkage.rolloutId),
        sourceHarness: "codex",
        sourcePath: linkage.sourcePath,
      });
    } else {
      refs.push({
        externalSessionId: linkage.rolloutId,
        fileKey: TRANSCRIPT_MAIN_FILE_KEY,
        sourceHarness: "codex",
        sourcePath: linkage.sourcePath,
      });
    }
  }
  return refs;
}

export function opencodeRefsFromSessions(
  files: readonly OpencodeMaterializedFile[]
): TranscriptFileRef[] {
  const refs: TranscriptFileRef[] = [];
  for (const file of files) {
    refs.push({
      externalSessionId: file.externalSessionId,
      fileKey: file.fileKey,
      sourceHarness: TranscriptSourceHarness.OpenCode,
      sourcePath: file.sourcePath,
    });
  }
  return refs;
}

export type TranscriptDiscoveryDeps = {
  listClaudeMainFiles: () => string[];
  listClaudeSubagentFiles: () => ClaudeSubagentTranscriptFile[];
  listCodexRolloutFiles: () => string[];
  mapCodexById: (
    sources: readonly string[]
  ) => Map<string, CodexRolloutLinkage>;
  listOpencodeMaterializedFiles: () => OpencodeMaterializedFile[];
};

const defaultDeps: TranscriptDiscoveryDeps = {
  listClaudeMainFiles: listClaudeMainTranscriptFiles,
  listClaudeSubagentFiles: listClaudeSubagentTranscriptFiles,
  listCodexRolloutFiles: listAllRolloutFiles,
  mapCodexById: mapCodexRolloutsById,
  listOpencodeMaterializedFiles: () => [],
};

export function discoverTranscriptFiles(
  overrides: Partial<TranscriptDiscoveryDeps> = {}
): TranscriptFileRef[] {
  const deps: TranscriptDiscoveryDeps = { ...defaultDeps, ...overrides };
  const claudeRefs = claudeRefsFromListings(
    deps.listClaudeMainFiles(),
    deps.listClaudeSubagentFiles()
  );
  const codexRefs = codexRefsFromRollouts(
    deps.mapCodexById(deps.listCodexRolloutFiles())
  );
  const opencodeRefs = opencodeRefsFromSessions(
    deps.listOpencodeMaterializedFiles()
  );
  return [...claudeRefs, ...codexRefs, ...opencodeRefs];
}

export type AttributableCodexRefs = {
  refs: TranscriptFileRef[];
  orphanCount: number;
};

export function codexRefsFromRolloutsAttributable(
  byId: ReadonlyMap<string, CodexRolloutLinkage>
): AttributableCodexRefs {
  const refs: TranscriptFileRef[] = [];
  let orphanCount = 0;
  for (const linkage of byId.values()) {
    const root = walkCodexRootLinkage(linkage, byId);
    if (effectiveParentId(root) !== null) {
      orphanCount += 1;
      continue;
    }
    const isDescendant = root.rolloutId !== linkage.rolloutId;
    refs.push({
      externalSessionId: root.rolloutId,
      fileKey: isDescendant
        ? subagentFileKey(linkage.rolloutId)
        : TRANSCRIPT_MAIN_FILE_KEY,
      sourceHarness: TranscriptSourceHarness.Codex,
      sourcePath: linkage.sourcePath,
    });
  }
  return { refs, orphanCount };
}

export function discoverTranscriptFilesWithEvidence(
  overrides: Partial<TranscriptDiscoveryDeps> = {}
): AttributableCodexRefs {
  const deps: TranscriptDiscoveryDeps = { ...defaultDeps, ...overrides };
  const claudeRefs = claudeRefsFromListings(
    deps.listClaudeMainFiles(),
    deps.listClaudeSubagentFiles()
  );
  return transcriptFilesFromAttributableRollouts(
    claudeRefs,
    deps.mapCodexById(deps.listCodexRolloutFiles()),
    deps.listOpencodeMaterializedFiles()
  );
}

export function transcriptFilesFromAttributableRollouts(
  claudeRefs: readonly TranscriptFileRef[],
  rollouts: ReadonlyMap<string, CodexRolloutLinkage>,
  opencodeFiles: readonly OpencodeMaterializedFile[] = []
): AttributableCodexRefs {
  const codex = codexRefsFromRolloutsAttributable(rollouts);
  const opencodeRefs = opencodeRefsFromSessions(opencodeFiles);
  return {
    refs: [...claudeRefs, ...codex.refs, ...opencodeRefs],
    orphanCount: codex.orphanCount,
  };
}
