import { firstAttributionRecord } from "@repo/attribution-engine/session";
import {
  listAllTranscriptFiles,
  listClaudeSubagentTranscriptFiles,
} from "../collectors/claude/claude-home.js";
import {
  getCodexArchivedDir,
  getCodexSessionsDir,
  listAllRolloutFiles,
} from "../collectors/codex/codex-home.js";
import {
  codexRolloutLinkageFromPrefix,
  mapCodexRolloutsById,
} from "../collectors/codex/codex-subagent-rollouts.js";
import { isImportableSourcePath } from "../collectors/engine/source-admission.js";
import {
  claudeRefsFromListings,
  transcriptFilesFromAttributableRollouts,
} from "../transcript-sync/transcript-discovery.js";

export async function discoverAttributionTranscripts() {
  const claudeRefs = claudeRefsFromListings(
    listAllTranscriptFiles(),
    listClaudeSubagentTranscriptFiles()
  );
  const sources = listAllRolloutFiles({ includeCompressed: true });
  const rollouts = mapCodexRolloutsById(
    sources.filter((path) => !path.endsWith(".zst"))
  );
  const roots = [getCodexSessionsDir(), getCodexArchivedDir()];
  for (const path of sources) {
    if (path.endsWith(".zst") && isImportableSourcePath(path, roots)) {
      const line = await firstAttributionRecord(path).catch(() => undefined);
      if (line) {
        const linkage = codexRolloutLinkageFromPrefix(path, line);
        if (!rollouts.has(linkage.rolloutId)) {
          rollouts.set(linkage.rolloutId, linkage);
        }
      }
    }
  }
  return transcriptFilesFromAttributableRollouts(claudeRefs, rollouts);
}
